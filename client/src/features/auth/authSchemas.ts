import { z } from 'zod';

const FIRM_CODE_PATTERN = /^[A-Za-z0-9_-]{2,20}$/;
const SAFE_RELATIVE_PATH_PATTERN = /^\/(?!\/)/;

export interface PasswordRequirementItem {
  id: string;
  label: string;
  met: boolean;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function evaluatePasswordRequirements(password: string): PasswordRequirementItem[] {
  return [
    { id: 'minLength', label: 'At least 10 characters', met: password.length >= 10 },
    { id: 'maxBytes', label: 'At most 72 UTF-8 bytes', met: utf8ByteLength(password) <= 72 },
    { id: 'upper', label: 'At least one uppercase letter (A–Z)', met: /[A-Z]/.test(password) },
    { id: 'lower', label: 'At least one lowercase letter (a–z)', met: /[a-z]/.test(password) },
    { id: 'digit', label: 'At least one digit (0–9)', met: /\d/.test(password) },
    {
      id: 'special',
      label: 'At least one special character',
      met: /[^A-Za-z0-9\s]/.test(password),
    },
  ];
}

const strongPasswordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((val) => utf8ByteLength(val) <= 72, 'Password must be at most 72 UTF-8 bytes')
  .refine((val) => /[A-Z]/.test(val), 'Include at least one uppercase letter')
  .refine((val) => /[a-z]/.test(val), 'Include at least one lowercase letter')
  .refine((val) => /\d/.test(val), 'Include at least one digit')
  .refine((val) => /[^A-Za-z0-9\s]/.test(val), 'Include at least one special character');

export const firmLoginFormSchema = z.object({
  firmCode: z
    .string()
    .trim()
    .regex(FIRM_CODE_PATTERN, 'Firm Code must be 2–20 chars (A–Z, 0–9, _, -)'),
  identifier: z.string().trim().min(3, 'Enter your email address or mobile number').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});

export const platformLoginFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});

export const forgotPasswordFormSchema = z
  .object({
    actorType: z.enum(['firmUser', 'platformAdmin']),
    firmCode: z.string().trim().max(20).optional(),
    identifier: z.string().trim().min(3, 'Enter your email address or mobile number').max(254),
  })
  .superRefine((data, ctx) => {
    if (data.actorType === 'firmUser') {
      if (!data.firmCode || !FIRM_CODE_PATTERN.test(data.firmCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['firmCode'],
          message: 'Firm Code is required (2–20 chars: A–Z, 0–9, _, -)',
        });
      }
    }
  });

export const tokenPasswordFormSchema = z
  .object({
    actorType: z.enum(['firmUser', 'platformAdmin']),
    firmCode: z.string().trim().max(20).optional(),
    token: z.string().trim().min(1, 'Token is required').max(256),
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, 'Confirm your new password'),
  })
  .superRefine((data, ctx) => {
    if (data.actorType === 'firmUser') {
      if (!data.firmCode || !FIRM_CODE_PATTERN.test(data.firmCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['firmCode'],
          message: 'Firm Code is required (2–20 chars: A–Z, 0–9, _, -)',
        });
      }
    }
    if (data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
  });

export type FirmLoginFormValues = z.infer<typeof firmLoginFormSchema>;
export type PlatformLoginFormValues = z.infer<typeof platformLoginFormSchema>;
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordFormSchema>;
export type TokenPasswordFormValues = z.infer<typeof tokenPasswordFormSchema>;

/**
 * Prevents open-redirect attacks by permitting strictly same-origin relative paths.
 */
export function sanitizeRedirectPath(candidate: unknown, fallback = '/firm'): string {
  if (typeof candidate !== 'string') {
    return fallback;
  }
  const trimmed = candidate.trim();
  if (!SAFE_RELATIVE_PATH_PATTERN.test(trimmed) || trimmed.includes('\\')) {
    return fallback;
  }
  return trimmed;
}
