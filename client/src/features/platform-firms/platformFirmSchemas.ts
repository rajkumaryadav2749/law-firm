import { z } from 'zod';

export const FIRM_STATUS_VALUES = ['pending', 'active', 'suspended', 'archived'] as const;
export type FirmStatusValue = (typeof FIRM_STATUS_VALUES)[number];

export const PLATFORM_FIRM_SORT_OPTIONS = [
  { value: 'createdAt', label: 'Created Date' },
  { value: 'updatedAt', label: 'Updated Date' },
  { value: 'firmCode', label: 'Firm Code' },
  { value: 'shortCode', label: 'Short Code' },
  { value: 'displayName', label: 'Display Name' },
  { value: 'legalName', label: 'Legal Name' },
  { value: 'status', label: 'Status' },
  { value: 'onboardedAt', label: 'Onboarded Date' },
] as const;

export type PlatformFirmSortField = (typeof PLATFORM_FIRM_SORT_OPTIONS)[number]['value'];

const FIRM_CODE_PATTERN = /^[A-Z0-9_-]{2,20}$/;
const SHORT_CODE_PATTERN = /^[A-Z0-9_-]{2,12}$/;

export function normalizeCodeInput(value: string): string {
  return value.trim().toUpperCase();
}

export const createFirmFormSchema = z.object({
  firmCode: z
    .string()
    .trim()
    .transform((val) => val.toUpperCase())
    .refine(
      (val) => FIRM_CODE_PATTERN.test(val),
      'Firm Code must be 2–20 characters (A–Z, 0–9, _, or -). Automatically uppercased.',
    ),
  shortCode: z
    .string()
    .trim()
    .transform((val) => val.toUpperCase())
    .refine(
      (val) => SHORT_CODE_PATTERN.test(val),
      'Short Code must be 2–12 characters (A–Z, 0–9, _, or -). Automatically uppercased.',
    ),
  legalName: z
    .string()
    .trim()
    .min(2, 'Legal Name must be at least 2 characters.')
    .max(200, 'Legal Name must be at most 200 characters.'),
  displayName: z
    .string()
    .trim()
    .max(120, 'Display Name must be at most 120 characters.')
    .refine(
      (val) => val.length === 0 || val.length >= 2,
      'Display Name must be at least 2 characters when provided.',
    ),
  activateImmediately: z.boolean(),
  reason: z
    .string()
    .trim()
    .max(500, 'Notes must be at most 500 characters.')
    .refine(
      (val) => val.length === 0 || val.length >= 3,
      'Notes must be at least 3 characters when provided.',
    ),
});

export type CreateFirmFormInput = z.input<typeof createFirmFormSchema>;
export type CreateFirmFormValues = z.output<typeof createFirmFormSchema>;

export const editFirmFormSchema = z.object({
  firmCode: z
    .string()
    .trim()
    .transform((val) => val.toUpperCase())
    .refine(
      (val) => FIRM_CODE_PATTERN.test(val),
      'Firm Code must be 2–20 characters (A–Z, 0–9, _, or -).',
    ),
  shortCode: z
    .string()
    .trim()
    .transform((val) => val.toUpperCase())
    .refine(
      (val) => SHORT_CODE_PATTERN.test(val),
      'Short Code must be 2–12 characters (A–Z, 0–9, _, or -).',
    ),
  legalName: z
    .string()
    .trim()
    .min(2, 'Legal Name must be at least 2 characters.')
    .max(200, 'Legal Name must be at most 200 characters.'),
  displayName: z
    .string()
    .trim()
    .min(2, 'Display Name must be at least 2 characters.')
    .max(120, 'Display Name must be at most 120 characters.'),
});

export type EditFirmFormInput = z.input<typeof editFirmFormSchema>;
export type EditFirmFormValues = z.output<typeof editFirmFormSchema>;

export const lifecycleReasonFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters.')
    .max(500, 'Reason must be at most 500 characters.'),
});

export type LifecycleReasonFormValues = z.infer<typeof lifecycleReasonFormSchema>;

export const optionalLifecycleReasonFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .max(500, 'Reason must be at most 500 characters.')
    .refine(
      (val) => val.length === 0 || val.length >= 3,
      'Reason must be at least 3 characters when provided.',
    ),
});

export type OptionalLifecycleReasonFormValues = z.infer<typeof optionalLifecycleReasonFormSchema>;
