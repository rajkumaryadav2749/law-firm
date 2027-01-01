import { z } from 'zod';

export const BANK_ACCOUNT_TYPES = ['current', 'savings', 'overdraft'] as const;
export type BankAccountType = (typeof BANK_ACCOUNT_TYPES)[number];

export const NUMBERING_SEPARATORS = ['/', '-'] as const;
export type NumberingSeparator = (typeof NUMBERING_SEPARATORS)[number];

export const APPROVAL_TARGET_TYPES = [
  'expense',
  'counselFeeOverride',
  'invoiceFinalization',
  'financialAdjustment',
  'creditNote',
] as const;
export type ApprovalTargetType = (typeof APPROVAL_TARGET_TYPES)[number];

export const INDIAN_PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const INDIAN_GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const INDIAN_IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const INDIAN_STATE_CODE_PATTERN = /^(0[1-9]|[12][0-9]|3[0-8]|97|99)$/;
export const INDIAN_PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const BANK_ACCOUNT_NUMBER_PATTERN = /^[0-9]{9,18}$/;
export const NUMBERING_PREFIX_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
export const EXPENSE_CATEGORY_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_]{0,39}$/;
export const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const FINANCIAL_YEAR_PATTERN = /^\d{4}-\d{2}$/;

export interface ApprovalFlagMeta {
  key: ApprovalTargetType;
  label: string;
  defaultValue: boolean;
  defaultBadge: 'Default OFF' | 'Default ON';
  impactDescription: string;
}

/**
 * Canonical `C22-05` approval flag metadata matching backend defaults:
 * Expense Approval defaults OFF; the other 4 governance controls default ON.
 */
export const APPROVAL_FLAG_METADATA: readonly ApprovalFlagMeta[] = [
  {
    key: 'expense',
    label: 'Expense Approval',
    defaultValue: false,
    defaultBadge: 'Default OFF',
    impactDescription:
      'When ON, newly submitted expenses require single-level approval before inclusion in Cash P&L. When OFF, paid expenses post with status notRequired.',
  },
  {
    key: 'counselFeeOverride',
    label: 'Counsel Fee Override Approval',
    defaultValue: true,
    defaultBadge: 'Default ON',
    impactDescription:
      'Requires approval whenever a user overrides the W.E.F. counsel fee rate on a hearing, conference, or drafting line.',
  },
  {
    key: 'invoiceFinalization',
    label: 'Invoice Finalization Approval',
    defaultValue: true,
    defaultBadge: 'Default ON',
    impactDescription:
      'Requires single-level sign-off before a draft invoice is locked, numbered, and posted to client ledgers.',
  },
  {
    key: 'financialAdjustment',
    label: 'Financial Adjustment Approval',
    defaultValue: true,
    defaultBadge: 'Default ON',
    impactDescription:
      'Requires approval for authorized adjustment journals, including closed-period adjustment exceptions.',
  },
  {
    key: 'creditNote',
    label: 'Credit Note Approval',
    defaultValue: true,
    defaultBadge: 'Default ON',
    impactDescription:
      'Requires approval before issuing credit notes against finalized client invoices.',
  },
] as const;

export const SERIES_PREFIX_LABELS: ReadonlyArray<{
  key:
    | 'filePrefix'
    | 'invoicePrefix'
    | 'receiptPrefix'
    | 'creditNotePrefix'
    | 'counselPaymentPrefix'
    | 'journalPrefix'
    | 'adjustmentPrefix';
  numberType:
    'file' | 'invoice' | 'receipt' | 'creditNote' | 'counselPayment' | 'journal' | 'adjustment';
  label: string;
}> = [
  { key: 'filePrefix', numberType: 'file', label: 'Project File' },
  { key: 'invoicePrefix', numberType: 'invoice', label: 'Client Invoice' },
  { key: 'receiptPrefix', numberType: 'receipt', label: 'Client Receipt' },
  { key: 'creditNotePrefix', numberType: 'creditNote', label: 'Credit Note' },
  { key: 'counselPaymentPrefix', numberType: 'counselPayment', label: 'Counsel Payment' },
  { key: 'journalPrefix', numberType: 'journal', label: 'Journal Entry' },
  { key: 'adjustmentPrefix', numberType: 'adjustment', label: 'Financial Adjustment' },
];

export function hasMatchingPanAndGstin(
  pan: string | null | undefined,
  primaryGstin: string | null | undefined,
): boolean {
  if (!pan || !primaryGstin) {
    return true;
  }
  return primaryGstin.trim().toUpperCase().slice(2, 12) === pan.trim().toUpperCase();
}

export function isValidDateOnlyString(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) {
    return false;
  }
  const [yStr, mStr, dStr] = value.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidFinancialYearString(value: string): boolean {
  if (!FINANCIAL_YEAR_PATTERN.test(value)) {
    return false;
  }
  const [startStr, endStr] = value.split('-');
  const startYear = Number(startStr);
  const endTwoDigit = Number(endStr);
  return endTwoDigit === (startYear + 1) % 100;
}

const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getCurrentIstDateOnly(referenceDate: Date = new Date()): string {
  const parts = istDateFormatter.formatToParts(referenceDate);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

export function getCurrentIstFinancialYear(referenceDate: Date = new Date()): string {
  const dateOnly = getCurrentIstDateOnly(referenceDate);
  const [yStr, mStr] = dateOnly.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const startYear = month >= 4 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function formatSampleSequenceNumber(input: {
  prefix: string;
  financialYear: string;
  sequenceValue?: number;
  padding: number;
  separator: NumberingSeparator;
}): string {
  const normalizedPrefix = input.prefix.trim().toUpperCase() || 'PREFIX';
  const seq = String(input.sequenceValue ?? 1).padStart(input.padding, '0');
  return `${normalizedPrefix}${input.separator}${input.financialYear}${input.separator}${seq}`;
}

export const officeAddressFormSchema = z.object({
  line1: z.string().trim().min(1, 'Address line 1 is required').max(200),
  line2: z.string().trim().max(200),
  city: z.string().trim().min(1, 'City is required').max(100),
  state: z.string().trim().min(1, 'State is required').max(100),
  stateCode: z
    .string()
    .trim()
    .regex(INDIAN_STATE_CODE_PATTERN, 'Enter a valid 2-digit GST state code (e.g. 27)'),
  pincode: z.string().trim().regex(INDIAN_PINCODE_PATTERN, 'Enter a valid 6-digit pincode'),
  country: z.string().trim().min(2, 'Country is required').max(80),
});

export const contactFormSchema = z.object({
  phone: z.string().trim().max(25),
  alternatePhone: z.string().trim().max(25),
  email: z
    .string()
    .trim()
    .refine(
      (val) => val.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
      'Enter a valid email address',
    ),
  website: z
    .string()
    .trim()
    .refine(
      (val) => val.length === 0 || /^https?:\/\/.+/i.test(val),
      'Website must start with http:// or https://',
    ),
});

export const bankAccountFormSchema = z.object({
  accountHolderName: z.string().trim().min(2, 'Account holder name is required').max(150),
  bankName: z.string().trim().min(2, 'Bank name is required').max(150),
  branchName: z.string().trim().max(150),
  accountNumber: z
    .string()
    .trim()
    .regex(BANK_ACCOUNT_NUMBER_PATTERN, 'Account number must be 9 to 18 numeric digits'),
  ifscCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(INDIAN_IFSC_PATTERN, 'Enter a valid Indian IFSC code (e.g. HDFC0001234)'),
  accountType: z.enum(BANK_ACCOUNT_TYPES),
});

export const expenseCategoryItemSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      EXPENSE_CATEGORY_CODE_PATTERN,
      'Code must be uppercase alphanumeric or underscore (max 40 chars)',
    ),
  label: z.string().trim().min(1, 'Category label is required').max(100),
  isSystemDefault: z.boolean(),
  isActive: z.boolean(),
});

export const firmProfileSettingsFormSchema = z
  .object({
    includeOfficeAddress: z.boolean(),
    officeAddress: officeAddressFormSchema.optional(),
    includeContact: z.boolean(),
    contact: contactFormSchema.optional(),
    barRegistrationNo: z.string().trim().max(80),
    pan: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (v) => v.length === 0 || INDIAN_PAN_PATTERN.test(v),
        'Invalid Indian PAN format (e.g. ABCDE1234F)',
      ),
    primaryGstin: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (v) => v.length === 0 || INDIAN_GSTIN_PATTERN.test(v),
        'Invalid 15-character Indian GSTIN format',
      ),
    includeBankAccount: z.boolean(),
    bankAccount: bankAccountFormSchema.optional(),
    invoiceTermsAndConditions: z.string().trim().max(4000),
    defaultInvoiceDueDays: z
      .number()
      .int('Due days must be a whole number')
      .min(0, 'Due days cannot be negative')
      .max(365, 'Due days cannot exceed 365'),
    expenseCategories: z
      .array(expenseCategoryItemSchema)
      .min(1, 'At least one expense category is required')
      .max(100, 'At most 100 expense categories are allowed'),
  })
  .superRefine((val, ctx) => {
    const panVal = val.pan.length > 0 ? val.pan : null;
    const gstinVal = val.primaryGstin.length > 0 ? val.primaryGstin : null;
    if (!hasMatchingPanAndGstin(panVal, gstinVal)) {
      ctx.addIssue({
        code: 'custom',
        path: ['primaryGstin'],
        message: 'PAN embedded in primary GSTIN (characters 3–12) must match firm PAN',
      });
    }

    const seenCodes = new Set<string>();
    const seenLabels = new Set<string>();
    let activeCount = 0;
    for (const [idx, cat] of val.expenseCategories.entries()) {
      const normCode = cat.code.trim().toUpperCase();
      const normLabel = cat.label.trim().toLowerCase();
      if (seenCodes.has(normCode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['expenseCategories', idx, 'code'],
          message: `Duplicate category code "${normCode}"`,
        });
      }
      if (seenLabels.has(normLabel)) {
        ctx.addIssue({
          code: 'custom',
          path: ['expenseCategories', idx, 'label'],
          message: `Duplicate category label "${cat.label}"`,
        });
      }
      seenCodes.add(normCode);
      seenLabels.add(normLabel);
      if (cat.isActive) activeCount += 1;
    }
    if (activeCount === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['expenseCategories'],
        message: 'At least one expense category must remain active',
      });
    }
  });

const prefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    NUMBERING_PREFIX_PATTERN,
    'Prefix must be 1–20 uppercase alphanumeric characters or hyphens',
  );

export const firmNumberingPrefixesFormSchema = z
  .object({
    filePrefix: prefixSchema,
    invoicePrefix: prefixSchema,
    receiptPrefix: prefixSchema,
    creditNotePrefix: prefixSchema,
    counselPaymentPrefix: prefixSchema,
    journalPrefix: prefixSchema,
    adjustmentPrefix: prefixSchema,
    sequencePadding: z
      .number()
      .int('Padding must be an integer')
      .min(3, 'Padding must be between 3 and 6')
      .max(6, 'Padding must be between 3 and 6'),
    separator: z.enum(NUMBERING_SEPARATORS),
  })
  .superRefine((val, ctx) => {
    const seen = new Map<string, string>();
    for (const meta of SERIES_PREFIX_LABELS) {
      const normalized = val[meta.key].trim().toUpperCase();
      const existingLabel = seen.get(normalized);
      if (existingLabel) {
        ctx.addIssue({
          code: 'custom',
          path: [meta.key],
          message: `Prefix "${normalized}" duplicates ${existingLabel}; all 7 prefixes must be unique`,
        });
      }
      seen.set(normalized, meta.label);
    }
  });

export const firmApprovalsFormSchema = z
  .object({
    approvalFlags: z.object({
      expense: z.boolean(),
      counselFeeOverride: z.boolean(),
      invoiceFinalization: z.boolean(),
      financialAdjustment: z.boolean(),
      creditNote: z.boolean(),
    }),
    effectiveFrom: z.string().trim(),
    reason: z
      .string()
      .trim()
      .min(3, 'Reason must be at least 3 characters')
      .max(500, 'Reason must be at most 500 characters'),
  })
  .superRefine((val, ctx) => {
    if (val.effectiveFrom.length === 0) {
      return;
    }
    if (!isValidDateOnlyString(val.effectiveFrom)) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveFrom'],
        message: 'Enter a valid date in YYYY-MM-DD format',
      });
      return;
    }
    const todayIst = getCurrentIstDateOnly();
    if (val.effectiveFrom < todayIst) {
      ctx.addIssue({
        code: 'custom',
        path: ['effectiveFrom'],
        message: 'Effective date cannot be in the past; changes apply prospectively only',
      });
    }
  });

export const firmPrivacyFormSchema = z.object({
  allowGroupFinanceSummary: z.boolean(),
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(500, 'Reason must be at most 500 characters'),
});
