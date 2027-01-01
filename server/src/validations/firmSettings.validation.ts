import { z } from 'zod';

import { BANK_ACCOUNT_TYPES, NUMBERING_SEPARATORS } from '@/constants/enums.js';
import {
  BANK_ACCOUNT_NUMBER_PATTERN,
  EXPENSE_CATEGORY_CODE_PATTERN,
  hasMatchingPanAndGstin,
  INDIAN_GSTIN_PATTERN,
  INDIAN_IFSC_PATTERN,
  INDIAN_PAN_PATTERN,
  INDIAN_PINCODE_PATTERN,
  INDIAN_STATE_CODE_PATTERN,
  NUMBERING_PREFIX_PATTERN,
} from '@/models/platform/firmSettings.model.js';
import { getFinancialYearBounds } from '@/utils/dateOnly.js';
import { createPaginationQuerySchema } from '@/utils/queryControls.js';
import { dateOnlySchema, objectIdHexSchema } from '@/validations/common.validation.js';

const nullableTrimmedString = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen, `Must be at most ${maxLen} characters`)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable();

const officeAddressSchema = z
  .object({
    line1: z.string().trim().min(1, 'Address line 1 is required').max(200),
    line2: nullableTrimmedString(200).optional().default(null),
    city: z.string().trim().min(1, 'City is required').max(100),
    state: z.string().trim().min(1, 'State is required').max(100),
    stateCode: z
      .string()
      .trim()
      .regex(INDIAN_STATE_CODE_PATTERN, 'Must be a valid 2-digit Indian GST state code'),
    pincode: z.string().trim().regex(INDIAN_PINCODE_PATTERN, 'Must be a valid 6-digit pincode'),
    country: z.string().trim().min(2).max(80).optional().default('India'),
  })
  .strict();

const contactSchema = z
  .object({
    phone: nullableTrimmedString(25).optional().default(null),
    alternatePhone: nullableTrimmedString(25).optional().default(null),
    email: z
      .union([z.string().trim().email('Must be a valid email').max(254), z.literal(''), z.null()])
      .transform((v) => (v === '' || v === null ? null : v.toLowerCase()))
      .optional()
      .default(null),
    website: z
      .union([
        z
          .string()
          .trim()
          .max(255)
          .refine(
            (val) => /^https?:\/\/.+/i.test(val),
            'Website must start with http:// or https://',
          ),
        z.literal(''),
        z.null(),
      ])
      .transform((v) => (v === '' || v === null ? null : v))
      .optional()
      .default(null),
  })
  .strict();

/**
 * Single bank account per firm (`OOS-11`). Arrays are strictly rejected.
 */
const bankAccountSchema = z
  .object({
    accountHolderName: z.string().trim().min(2, 'Account holder name is required').max(150),
    bankName: z.string().trim().min(2, 'Bank name is required').max(150),
    branchName: nullableTrimmedString(150).optional().default(null),
    accountNumber: z
      .string()
      .trim()
      .regex(BANK_ACCOUNT_NUMBER_PATTERN, 'Account number must be 9 to 18 numeric digits'),
    ifscCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(INDIAN_IFSC_PATTERN, 'Must be a valid Indian IFSC code (e.g. HDFC0001234)'),
    accountType: z.enum(BANK_ACCOUNT_TYPES).optional().default('current'),
  })
  .strict();

const expenseCategorySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        EXPENSE_CATEGORY_CODE_PATTERN,
        'Category code must be uppercase alphanumeric/underscore (max 40 chars)',
      ),
    label: z.string().trim().min(1, 'Category label is required').max(100),
    isSystemDefault: z.boolean().optional().default(false),
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const PROFILE_MUTATION_KEYS = [
  'officeAddress',
  'contact',
  'barRegistrationNo',
  'pan',
  'primaryGstin',
  'bankAccount',
  'logoDocumentId',
  'letterheadDocumentId',
  'invoiceTermsAndConditions',
  'defaultInvoiceDueDays',
  'expenseCategories',
] as const;

/**
 * Strict body DTO for `PATCH /api/v1/firm-settings`.
 * Explicitly rejects `firmId`/tenant spoofing, `bankAccounts`, `secondaryGstin`,
 * `gstins`, non-INR currency, non-April FY start, non-IST timezone, and `approvalFlags`/
 * `privacyFlags` (governed separately in `019.3`).
 */
export const updateFirmProfileSettingsSchema = z
  .object({
    expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer'),
    officeAddress: officeAddressSchema.nullable().optional(),
    contact: contactSchema.nullable().optional(),
    barRegistrationNo: nullableTrimmedString(80).optional(),
    pan: z
      .string()
      .trim()
      .toUpperCase()
      .regex(INDIAN_PAN_PATTERN, 'Invalid Indian PAN format (e.g. ABCDE1234F)')
      .nullable()
      .optional(),
    primaryGstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(INDIAN_GSTIN_PATTERN, 'Invalid 15-character Indian GSTIN format')
      .nullable()
      .optional(),
    bankAccount: bankAccountSchema.nullable().optional(),
    logoDocumentId: objectIdHexSchema.nullable().optional(),
    letterheadDocumentId: objectIdHexSchema.nullable().optional(),
    invoiceTermsAndConditions: z.string().trim().max(4000).optional(),
    defaultInvoiceDueDays: z.number().int().min(0).max(365).optional(),
    expenseCategories: z
      .array(expenseCategorySchema)
      .min(1, 'At least one expense category is required')
      .max(100, 'At most 100 expense categories are permitted')
      .superRefine((categories, ctx) => {
        const seenCodes = new Set<string>();
        const seenLabels = new Set<string>();
        let activeCount = 0;
        for (let i = 0; i < categories.length; i += 1) {
          const item = categories[i]!;
          const normCode = item.code.toUpperCase();
          const normLabel = item.label.toLowerCase();
          if (seenCodes.has(normCode)) {
            ctx.addIssue({
              code: 'custom',
              path: [i, 'code'],
              message: `Duplicate expense category code "${normCode}"`,
            });
          }
          if (seenLabels.has(normLabel)) {
            ctx.addIssue({
              code: 'custom',
              path: [i, 'label'],
              message: `Duplicate expense category label "${item.label}"`,
            });
          }
          seenCodes.add(normCode);
          seenLabels.add(normLabel);
          if (item.isActive) {
            activeCount += 1;
          }
        }
        if (activeCount === 0) {
          ctx.addIssue({
            code: 'custom',
            path: [],
            message: 'At least one expense category must remain active',
          });
        }
      })
      .optional(),
  })
  .strict()
  .superRefine((payload, ctx) => {
    const hasField = PROFILE_MUTATION_KEYS.some((key) => payload[key] !== undefined);
    if (!hasField) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide at least one profile setting field to update',
      });
    }
    if (
      payload.pan !== undefined &&
      payload.primaryGstin !== undefined &&
      !hasMatchingPanAndGstin(payload.pan, payload.primaryGstin)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['primaryGstin'],
        message: 'PAN embedded in primaryGstin (characters 3-12) must match firm PAN',
      });
    }
  });

export type UpdateFirmProfileSettingsDto = z.infer<typeof updateFirmProfileSettingsSchema>;

const prefixFieldSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    NUMBERING_PREFIX_PATTERN,
    'Prefix must be 1 to 20 uppercase alphanumeric characters or hyphens',
  );

const numberingPrefixesPatchSchema = z
  .object({
    filePrefix: prefixFieldSchema.optional(),
    invoicePrefix: prefixFieldSchema.optional(),
    receiptPrefix: prefixFieldSchema.optional(),
    creditNotePrefix: prefixFieldSchema.optional(),
    counselPaymentPrefix: prefixFieldSchema.optional(),
    journalPrefix: prefixFieldSchema.optional(),
    adjustmentPrefix: prefixFieldSchema.optional(),
    sequencePadding: z.number().int().min(3).max(6).optional(),
    separator: z.enum(NUMBERING_SEPARATORS).optional(),
  })
  .strict();

export const updateFirmNumberingPrefixesSchema = z
  .object({
    expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer'),
    numberingPrefixes: numberingPrefixesPatchSchema.refine(
      (patch) => Object.values(patch).some((value) => value !== undefined),
      'Provide at least one numbering prefix field to update',
    ),
  })
  .strict();

export type UpdateFirmNumberingPrefixesDto = z.infer<typeof updateFirmNumberingPrefixesSchema>;

export const listNumberingCountersQuerySchema = z
  .object({
    financialYear: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}$/, 'financialYear must match YYYY-YY (e.g. 2026-27)')
      .refine((fy) => {
        try {
          getFinancialYearBounds(fy);
          return true;
        } catch {
          return false;
        }
      }, 'financialYear end suffix must be consecutive (e.g. 2026-27)')
      .optional(),
  })
  .strict();

export type ListNumberingCountersQueryDto = z.infer<typeof listNumberingCountersQuerySchema>;

const approvalFlagsPatchSchema = z
  .object({
    expense: z.boolean().optional(),
    counselFeeOverride: z.boolean().optional(),
    invoiceFinalization: z.boolean().optional(),
    financialAdjustment: z.boolean().optional(),
    creditNote: z.boolean().optional(),
  })
  .strict();

export const updateFirmApprovalFlagsSchema = z
  .object({
    expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer'),
    approvalFlags: approvalFlagsPatchSchema.refine(
      (patch) => Object.values(patch).some((value) => value !== undefined),
      'Provide at least one approval flag to update',
    ),
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
    effectiveFrom: dateOnlySchema.optional(),
  })
  .strict();

export type UpdateFirmApprovalFlagsDto = z.infer<typeof updateFirmApprovalFlagsSchema>;

export const updateFirmPrivacyFlagsSchema = z
  .object({
    expectedVersion: z.number().int().min(1, 'expectedVersion must be a positive integer'),
    privacyFlags: z
      .object({
        allowGroupFinanceSummary: z.boolean(),
      })
      .strict(),
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
  })
  .strict();

export type UpdateFirmPrivacyFlagsDto = z.infer<typeof updateFirmPrivacyFlagsSchema>;

export const listFirmSettingsAuditQuerySchema = createPaginationQuerySchema({
  allowedSortFields: ['createdAt'],
  defaultSortField: 'createdAt',
  defaultSortOrder: 'desc',
});

export type ListFirmSettingsAuditQueryDto = z.infer<typeof listFirmSettingsAuditQuerySchema>;
