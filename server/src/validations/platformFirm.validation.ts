import { z } from 'zod';

import { FIRM_STATUSES } from '@/constants/enums.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { objectIdHexSchema } from '@/validations/common.validation.js';

export const PLATFORM_FIRM_SORT_FIELDS = [
  'firmCode',
  'shortCode',
  'displayName',
  'legalName',
  'status',
  'onboardedAt',
  'createdAt',
  'updatedAt',
] as const;

const FIRM_CODE_PATTERN = /^[A-Z0-9_-]{2,20}$/;
const SHORT_CODE_PATTERN = /^[A-Z0-9_-]{2,12}$/;

const normalizedFirmCodeField = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(
    (value) => FIRM_CODE_PATTERN.test(value),
    'firmCode must be 2-20 characters using A-Z, 0-9, underscore, or hyphen',
  );

const normalizedShortCodeField = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(
    (value) => SHORT_CODE_PATTERN.test(value),
    'shortCode must be 2-12 characters using A-Z, 0-9, underscore, or hyphen',
  );

export const platformFirmIdParamsSchema = z
  .object({
    id: objectIdHexSchema,
  })
  .strict();

export const listPlatformFirmsQuerySchema = createPaginationQuerySchema({
  allowedSortFields: PLATFORM_FIRM_SORT_FIELDS,
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
})
  .extend({
    status: z.enum(FIRM_STATUSES).optional(),
    search: z
      .preprocess(
        (value) => (value === '' || value === null ? undefined : value),
        z.string().trim().min(1).max(120).optional(),
      )
      .optional(),
  })
  .strict();

export const createPlatformFirmSchema = z
  .object({
    firmCode: normalizedFirmCodeField,
    shortCode: normalizedShortCodeField,
    legalName: z.string().trim().min(2, 'legalName must be at least 2 characters').max(200),
    displayName: z
      .string()
      .trim()
      .min(2, 'displayName must be at least 2 characters')
      .max(120)
      .optional(),
    activateImmediately: z.boolean().optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const updatePlatformFirmSchema = z
  .object({
    firmCode: normalizedFirmCodeField.optional(),
    shortCode: normalizedShortCodeField.optional(),
    legalName: z
      .string()
      .trim()
      .min(2, 'legalName must be at least 2 characters')
      .max(200)
      .optional(),
    displayName: z
      .string()
      .trim()
      .min(2, 'displayName must be at least 2 characters')
      .max(120)
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.firmCode !== undefined ||
      data.shortCode !== undefined ||
      data.legalName !== undefined ||
      data.displayName !== undefined,
    { message: 'At least one updatable field is required' },
  );

export const activateFirmCommandSchema = z
  .object({
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .strict();

export const firmReasonCommandSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
  })
  .strict();

export const listFirmAuditQuerySchema = createPaginationQuerySchema({
  allowedSortFields: ['createdAt'],
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
}).strict();

export type PlatformFirmIdParams = z.infer<typeof platformFirmIdParamsSchema>;
export type ListPlatformFirmsQuery = z.infer<typeof listPlatformFirmsQuerySchema>;
export type CreatePlatformFirmDto = z.infer<typeof createPlatformFirmSchema>;
export type UpdatePlatformFirmDto = z.infer<typeof updatePlatformFirmSchema>;
export type ActivateFirmCommandDto = z.infer<typeof activateFirmCommandSchema>;
export type FirmReasonCommandDto = z.infer<typeof firmReasonCommandSchema>;
export type ListFirmAuditQuery = z.infer<typeof listFirmAuditQuerySchema>;
