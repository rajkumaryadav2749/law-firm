import mongoose, { type Model, Schema } from 'mongoose';

import { COLLECTIONS } from '@/constants/collections.js';
import {
  APPROVAL_TARGET_TYPES,
  type ApprovalTargetType,
  BANK_ACCOUNT_TYPES,
  type BankAccountType,
  NUMBERING_SEPARATORS,
  type NumberingSeparator,
} from '@/constants/enums.js';
import { isValidDateOnly } from '@/utils/dateOnly.js';
import {
  applyStandardSchemaOptions,
  createOptimisticVersionField,
  createTenantField,
} from '@/utils/mongooseConventions.js';

export const INDIAN_PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const INDIAN_GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const INDIAN_IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const INDIAN_STATE_CODE_PATTERN = /^(0[1-9]|[12][0-9]|3[0-8]|97|99)$/;
export const INDIAN_PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const BANK_ACCOUNT_NUMBER_PATTERN = /^[0-9]{9,18}$/;
export const NUMBERING_PREFIX_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
export const EXPENSE_CATEGORY_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_]{0,39}$/;

/**
 * Exact 7 canonical default expense categories (`docs/02` `EXP-01`, `docs/03` C.1).
 */
export const DEFAULT_EXPENSE_CATEGORIES: ReadonlyArray<{
  readonly code: string;
  readonly label: string;
  readonly isSystemDefault: true;
  readonly isActive: true;
}> = Object.freeze([
  Object.freeze({ code: 'XEROX', label: 'Xerox', isSystemDefault: true, isActive: true }),
  Object.freeze({ code: 'PRINTING', label: 'Printing', isSystemDefault: true, isActive: true }),
  Object.freeze({ code: 'TYPING', label: 'Typing', isSystemDefault: true, isActive: true }),
  Object.freeze({ code: 'SCANNING', label: 'Scanning', isSystemDefault: true, isActive: true }),
  Object.freeze({
    code: 'STENOGRAPHER',
    label: 'Stenographer/Steno',
    isSystemDefault: true,
    isActive: true,
  }),
  Object.freeze({
    code: 'COURT_EXPENSES',
    label: 'Court Expenses',
    isSystemDefault: true,
    isActive: true,
  }),
  Object.freeze({
    code: 'MISCELLANEOUS',
    label: 'Miscellaneous',
    isSystemDefault: true,
    isActive: true,
  }),
]);

/**
 * Canonical mapping between the stored `collectionValidators.ts` (`001` migration)
 * keys inside `firm_settings.approvalFlags` and SRS `*RequiresApproval` labels
 * (`docs/02` Sec. C #6, `C22-05`).
 */
export const APPROVAL_FLAG_API_ALIASES = Object.freeze({
  expense: 'expenseRequiresApproval',
  counselFeeOverride: 'counselFeeOverrideRequiresApproval',
  invoiceFinalization: 'invoiceFinalizationRequiresApproval',
  financialAdjustment: 'financialAdjustmentRequiresApproval',
  creditNote: 'creditNoteRequiresApproval',
} as const);

export interface FirmOfficeAddress {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  stateCode: string;
  pincode: string;
  country: string;
}

export interface FirmContactDetails {
  phone: string | null;
  alternatePhone: string | null;
  email: string | null;
  website: string | null;
}

/**
 * Strictly singleton firm bank account (`OOS-11`: NEVER an array).
 */
export interface FirmBankAccount {
  accountHolderName: string;
  bankName: string;
  branchName: string | null;
  accountNumber: string;
  ifscCode: string;
  accountType: BankAccountType;
}

export interface FirmNumberingPrefixes {
  filePrefix: string;
  invoicePrefix: string;
  receiptPrefix: string;
  creditNotePrefix: string;
  counselPaymentPrefix: string;
  journalPrefix: string;
  adjustmentPrefix: string;
  sequencePadding: number;
  separator: NumberingSeparator;
}

export interface FirmExpenseCategory {
  code: string;
  label: string;
  isSystemDefault: boolean;
  isActive: boolean;
}

/**
 * Exact 5 approval booleans matching `collectionValidators.ts` (`C22-05`):
 * `expense` defaults `false`; the other four default `true`.
 */
export interface FirmApprovalFlags {
  expense: boolean;
  counselFeeOverride: boolean;
  invoiceFinalization: boolean;
  financialAdjustment: boolean;
  creditNote: boolean;
}

/**
 * Privacy flag matching `collectionValidators.ts` (`RC-06`): defaults `false`.
 */
export interface FirmPrivacyFlags {
  allowGroupFinanceSummary: boolean;
}

export interface ScheduledApprovalChange {
  targetValue: boolean;
  effectiveFrom: string;
  scheduledAt: Date;
  scheduledBy: mongoose.Types.ObjectId;
  reason: string;
}

export type ScheduledApprovalChanges = Partial<Record<ApprovalTargetType, ScheduledApprovalChange>>;

export interface FirmSettingsDocument {
  firmId: mongoose.Types.ObjectId;
  officeAddress: FirmOfficeAddress | null;
  contact: FirmContactDetails | null;
  barRegistrationNo: string | null;
  pan: string | null;
  primaryGstin: string | null;
  bankAccount: FirmBankAccount | null;
  logoDocumentId: mongoose.Types.ObjectId | null;
  letterheadDocumentId: mongoose.Types.ObjectId | null;
  invoiceTermsAndConditions: string;
  defaultInvoiceDueDays: number;
  currency: 'INR';
  timezone: 'Asia/Kolkata';
  financialYearStartMonth: 4;
  numberingPrefixes: FirmNumberingPrefixes;
  expenseCategories: FirmExpenseCategory[];
  approvalFlags: FirmApprovalFlags;
  scheduledApprovalChanges: ScheduledApprovalChanges;
  lastPolicyChangeAt: Date | null;
  privacyFlags: FirmPrivacyFlags;
  allowGroupFinanceSummaryUpdatedAt: Date | null;
  allowGroupFinanceSummaryUpdatedBy: mongoose.Types.ObjectId | null;
  version: number;
  updatedBy: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export function createDefaultApprovalFlags(): FirmApprovalFlags {
  return {
    expense: false,
    counselFeeOverride: true,
    invoiceFinalization: true,
    financialAdjustment: true,
    creditNote: true,
  };
}

export function createDefaultPrivacyFlags(): FirmPrivacyFlags {
  return {
    allowGroupFinanceSummary: false,
  };
}

export function createDefaultExpenseCategories(): FirmExpenseCategory[] {
  return DEFAULT_EXPENSE_CATEGORIES.map((item) => ({ ...item }));
}

export function createDefaultNumberingPrefixes(shortCode?: string): FirmNumberingPrefixes {
  const cleaned = shortCode
    ? shortCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12)
    : '';
  const filePrefix = cleaned && NUMBERING_PREFIX_PATTERN.test(cleaned) ? cleaned : 'FILE';
  return {
    filePrefix,
    invoicePrefix: 'INV',
    receiptPrefix: 'RCPT',
    creditNotePrefix: 'CN',
    counselPaymentPrefix: 'CPAY',
    journalPrefix: 'JRN',
    adjustmentPrefix: 'ADJ',
    sequencePadding: 3,
    separator: '/',
  };
}

/**
 * Validates that PAN embedded at GSTIN chars `[2..12]` matches `pan` when both
 * values are present.
 */
export function hasMatchingPanAndGstin(
  pan: string | null | undefined,
  primaryGstin: string | null | undefined,
): boolean {
  if (!pan || !primaryGstin) {
    return true;
  }
  return primaryGstin.trim().toUpperCase().slice(2, 12) === pan.trim().toUpperCase();
}

const officeAddressSchema = new Schema<FirmOfficeAddress>(
  {
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200, default: null },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, required: true, trim: true, maxlength: 100 },
    stateCode: {
      type: String,
      required: true,
      trim: true,
      match: [INDIAN_STATE_CODE_PATTERN, 'Invalid 2-digit Indian GST state code'],
    },
    pincode: {
      type: String,
      required: true,
      trim: true,
      match: [INDIAN_PINCODE_PATTERN, 'Invalid 6-digit Indian pincode'],
    },
    country: { type: String, required: true, trim: true, maxlength: 80, default: 'India' },
  },
  { _id: false },
);

const contactSchema = new Schema<FirmContactDetails>(
  {
    phone: { type: String, trim: true, maxlength: 25, default: null },
    alternatePhone: { type: String, trim: true, maxlength: 25, default: null },
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    website: { type: String, trim: true, maxlength: 255, default: null },
  },
  { _id: false },
);

const bankAccountSchema = new Schema<FirmBankAccount>(
  {
    accountHolderName: { type: String, required: true, trim: true, maxlength: 150 },
    bankName: { type: String, required: true, trim: true, maxlength: 150 },
    branchName: { type: String, trim: true, maxlength: 150, default: null },
    accountNumber: {
      type: String,
      required: true,
      trim: true,
      match: [BANK_ACCOUNT_NUMBER_PATTERN, 'Account number must be 9 to 18 numeric digits'],
    },
    ifscCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: [INDIAN_IFSC_PATTERN, 'Invalid Indian IFSC code'],
    },
    accountType: {
      type: String,
      required: true,
      enum: [...BANK_ACCOUNT_TYPES],
      default: 'current',
    },
  },
  { _id: false },
);

const numberingPrefixesSchema = new Schema<FirmNumberingPrefixes>(
  {
    filePrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'FILE',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid file numbering prefix'],
    },
    invoicePrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'INV',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid invoice numbering prefix'],
    },
    receiptPrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'RCPT',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid receipt numbering prefix'],
    },
    creditNotePrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'CN',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid credit note numbering prefix'],
    },
    counselPaymentPrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'CPAY',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid counsel payment numbering prefix'],
    },
    journalPrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'JRN',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid journal numbering prefix'],
    },
    adjustmentPrefix: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      default: 'ADJ',
      match: [NUMBERING_PREFIX_PATTERN, 'Invalid adjustment numbering prefix'],
    },
    sequencePadding: {
      type: Number,
      required: true,
      default: 3,
      min: 3,
      max: 6,
      validate: {
        validator: (val: number) => Number.isInteger(val) && val >= 3 && val <= 6,
        message: 'sequencePadding must be an integer between 3 and 6',
      },
    },
    separator: {
      type: String,
      required: true,
      enum: [...NUMBERING_SEPARATORS],
      default: '/',
    },
  },
  { _id: false },
);

const expenseCategorySchema = new Schema<FirmExpenseCategory>(
  {
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      match: [EXPENSE_CATEGORY_CODE_PATTERN, 'Invalid expense category code'],
    },
    label: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    isSystemDefault: { type: Boolean, required: true, default: false },
    isActive: { type: Boolean, required: true, default: true },
  },
  { _id: false },
);

const approvalFlagsSchema = new Schema<FirmApprovalFlags>(
  {
    expense: { type: Boolean, required: true, default: false },
    counselFeeOverride: { type: Boolean, required: true, default: true },
    invoiceFinalization: { type: Boolean, required: true, default: true },
    financialAdjustment: { type: Boolean, required: true, default: true },
    creditNote: { type: Boolean, required: true, default: true },
  },
  { _id: false },
);

const scheduledApprovalChangeSchema = new Schema<ScheduledApprovalChange>(
  {
    targetValue: { type: Boolean, required: true },
    effectiveFrom: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (val: string) => isValidDateOnly(val),
        message: 'effectiveFrom must be a valid YYYY-MM-DD calendar date',
      },
    },
    scheduledAt: { type: Date, required: true },
    scheduledBy: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, required: true, trim: true, minlength: 3, maxlength: 500 },
  },
  { _id: false },
);

const scheduledApprovalChangesSchema = new Schema<ScheduledApprovalChanges>(
  {
    expense: { type: scheduledApprovalChangeSchema, default: undefined },
    counselFeeOverride: { type: scheduledApprovalChangeSchema, default: undefined },
    invoiceFinalization: { type: scheduledApprovalChangeSchema, default: undefined },
    financialAdjustment: { type: scheduledApprovalChangeSchema, default: undefined },
    creditNote: { type: scheduledApprovalChangeSchema, default: undefined },
  },
  { _id: false, strict: 'throw' },
);

const privacyFlagsSchema = new Schema<FirmPrivacyFlags>(
  {
    allowGroupFinanceSummary: { type: Boolean, required: true, default: false },
  },
  { _id: false },
);

/**
 * Firm-private singleton operational & policy configuration (`firm_settings`,
 * collection #2). Strictly matches `collectionValidators.ts` (`001` migration).
 * Enforces `OOS-11` (single primary GSTIN, single bankAccount object), locked
 * `INR`/`Asia/Kolkata`/April (`4`), `C22-05`/`RC-06` defaults, optimistic
 * `version`, and zero IP/device fields (`OOS-16`).
 */
const firmSettingsSchema = new Schema<FirmSettingsDocument>(
  {
    firmId: createTenantField(),
    officeAddress: {
      type: officeAddressSchema,
      default: null,
    },
    contact: {
      type: contactSchema,
      default: null,
    },
    barRegistrationNo: {
      type: String,
      trim: true,
      maxlength: 80,
      default: null,
    },
    pan: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
      match: [INDIAN_PAN_PATTERN, 'Invalid Indian PAN format'],
    },
    primaryGstin: {
      type: String,
      trim: true,
      uppercase: true,
      default: null,
      match: [INDIAN_GSTIN_PATTERN, 'Invalid 15-character Indian GSTIN format'],
      validate: {
        validator: function (value: string | null) {
          const ctx = this as unknown as { pan?: string | null } | null;
          return hasMatchingPanAndGstin(ctx?.pan, value);
        },
        message: 'PAN embedded in primaryGstin (characters 3-12) must match firm PAN',
      },
    },
    bankAccount: {
      type: bankAccountSchema,
      default: null,
    },
    logoDocumentId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    letterheadDocumentId: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    invoiceTermsAndConditions: {
      type: String,
      trim: true,
      maxlength: 4000,
      default: '',
    },
    defaultInvoiceDueDays: {
      type: Number,
      required: true,
      default: 30,
      min: 0,
      max: 365,
      validate: {
        validator: (val: number) => Number.isInteger(val) && val >= 0 && val <= 365,
        message: 'defaultInvoiceDueDays must be an integer between 0 and 365',
      },
    },
    currency: {
      type: String,
      required: true,
      enum: ['INR'],
      default: 'INR',
    },
    timezone: {
      type: String,
      required: true,
      enum: ['Asia/Kolkata'],
      default: 'Asia/Kolkata',
    },
    financialYearStartMonth: {
      type: Number,
      required: true,
      enum: [4],
      min: 4,
      max: 4,
      default: 4,
      validate: {
        validator: (val: number) => val === 4,
        message: 'financialYearStartMonth is locked to 4 (April)',
      },
    },
    numberingPrefixes: {
      type: numberingPrefixesSchema,
      required: true,
      default: () => createDefaultNumberingPrefixes(),
    },
    expenseCategories: {
      type: [expenseCategorySchema],
      required: true,
      default: () => createDefaultExpenseCategories(),
      validate: [
        {
          validator: (list: FirmExpenseCategory[]) =>
            Array.isArray(list) && list.length >= 1 && list.length <= 100,
          message: 'expenseCategories must contain between 1 and 100 entries',
        },
        {
          validator: (list: FirmExpenseCategory[]) => {
            if (!Array.isArray(list)) return false;
            const seenCodes = new Set<string>();
            const seenLabels = new Set<string>();
            for (const item of list) {
              const normCode = item.code.trim().toUpperCase();
              const normLabel = item.label.trim().toLowerCase();
              if (seenCodes.has(normCode) || seenLabels.has(normLabel)) {
                return false;
              }
              seenCodes.add(normCode);
              seenLabels.add(normLabel);
            }
            return true;
          },
          message: 'expenseCategories must have unique codes and labels within the firm',
        },
      ],
    },
    approvalFlags: {
      type: approvalFlagsSchema,
      required: true,
      default: () => createDefaultApprovalFlags(),
    },
    scheduledApprovalChanges: {
      type: scheduledApprovalChangesSchema,
      default: () => ({}),
    },
    lastPolicyChangeAt: {
      type: Date,
      default: null,
    },
    privacyFlags: {
      type: privacyFlagsSchema,
      required: true,
      default: () => createDefaultPrivacyFlags(),
    },
    allowGroupFinanceSummaryUpdatedAt: {
      type: Date,
      default: null,
    },
    allowGroupFinanceSummaryUpdatedBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
    version: createOptimisticVersionField(),
    updatedBy: {
      type: Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    collection: COLLECTIONS.FIRM_SETTINGS,
    timestamps: true,
  },
);

firmSettingsSchema.pre(
  'validate',
  function (this: mongoose.HydratedDocument<FirmSettingsDocument>) {
    if (Array.isArray(this.bankAccount)) {
      this.invalidate(
        'bankAccount',
        'Only a single bank account object is permitted per firm (OOS-11)',
      );
    }
    if (!hasMatchingPanAndGstin(this.pan, this.primaryGstin)) {
      this.invalidate(
        'primaryGstin',
        'PAN embedded in primaryGstin (characters 3-12) must match firm PAN',
      );
    }
    if (this.scheduledApprovalChanges) {
      const maybeSubdoc = this.scheduledApprovalChanges as {
        toObject?: () => Record<string, unknown>;
      };
      const plainScheduled =
        typeof maybeSubdoc.toObject === 'function'
          ? maybeSubdoc.toObject()
          : (this.scheduledApprovalChanges as Record<string, unknown>);
      for (const key of Object.keys(plainScheduled)) {
        if (!(APPROVAL_TARGET_TYPES as readonly string[]).includes(key)) {
          this.invalidate(
            'scheduledApprovalChanges',
            `Unknown approval flag key "${key}" in scheduledApprovalChanges`,
          );
        }
      }
    }
  },
);

firmSettingsSchema.index({ firmId: 1 }, { name: 'uq_firm_settings_firm_id', unique: true });

applyStandardSchemaOptions(firmSettingsSchema);

export const FirmSettingsModel: Model<FirmSettingsDocument> =
  (mongoose.models.FirmSettings as Model<FirmSettingsDocument> | undefined) ??
  mongoose.model<FirmSettingsDocument>('FirmSettings', firmSettingsSchema);
