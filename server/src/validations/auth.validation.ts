import { z } from 'zod';

import { SESSION_ACTOR_TYPES } from '@/constants/enums.js';
import { nonEmptyTrimmedString, strictDtoObject } from '@/validations/common.validation.js';

const actorTypeSchema = z.enum(SESSION_ACTOR_TYPES);
const loginPasswordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(128, 'Password must be at most 128 characters');
const tokenSchema = nonEmptyTrimmedString(256);

function enforceActorFirmCodeRule(
  data: { actorType: 'platformAdmin' | 'firmUser'; firmCode?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  if (data.actorType === 'firmUser' && !data.firmCode) {
    ctx.addIssue({
      code: 'custom',
      path: ['firmCode'],
      message: 'firmCode is required for firmUser',
    });
  }
  if (data.actorType === 'platformAdmin' && data.firmCode !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['firmCode'],
      message: 'firmCode must not be supplied for platformAdmin',
    });
  }
}

export const firmLoginSchema = strictDtoObject({
  firmCode: nonEmptyTrimmedString(20),
  identifier: nonEmptyTrimmedString(254),
  password: loginPasswordSchema,
});

export const platformAdminLoginSchema = strictDtoObject({
  email: nonEmptyTrimmedString(254),
  password: loginPasswordSchema,
});

export const requestPasswordResetSchema = strictDtoObject({
  actorType: actorTypeSchema,
  firmCode: nonEmptyTrimmedString(20).optional(),
  identifier: nonEmptyTrimmedString(254),
}).superRefine(enforceActorFirmCodeRule);

export const confirmPasswordResetSchema = strictDtoObject({
  actorType: actorTypeSchema,
  firmCode: nonEmptyTrimmedString(20).optional(),
  token: tokenSchema,
  newPassword: loginPasswordSchema,
}).superRefine(enforceActorFirmCodeRule);

export const acceptInviteSchema = strictDtoObject({
  actorType: actorTypeSchema,
  firmCode: nonEmptyTrimmedString(20).optional(),
  token: tokenSchema,
  newPassword: loginPasswordSchema,
}).superRefine(enforceActorFirmCodeRule);

export const changePasswordSchema = strictDtoObject({
  currentPassword: loginPasswordSchema,
  newPassword: loginPasswordSchema,
});

export type FirmLoginDto = z.infer<typeof firmLoginSchema>;
export type PlatformAdminLoginDto = z.infer<typeof platformAdminLoginSchema>;
export type RequestPasswordResetDto = z.infer<typeof requestPasswordResetSchema>;
export type ConfirmPasswordResetDto = z.infer<typeof confirmPasswordResetSchema>;
export type AcceptInviteDto = z.infer<typeof acceptInviteSchema>;
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;
