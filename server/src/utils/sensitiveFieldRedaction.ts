import type { UserType } from '@/constants/enums.js';
import type { UserFieldVisibility } from '@/models/access/user.model.js';

/**
 * Canonical 6 sensitive-field visibility flag keys aligned verbatim with
 * `UserFieldVisibility` (`server/src/models/access/user.model.ts`) and
 * `docs/04-personas-access-matrix-and-journeys.md` Section C Step 8 (`RBAC-007`).
 */
export const SENSITIVE_FIELD_FLAG_KEYS = [
  'canViewInternalSynopsis',
  'canViewBillingTotals',
  'canViewProjectProfitLoss',
  'canViewCounselFees',
  'canViewTaxAndBankDetails',
  'canViewAuditDiffs',
] as const;

export type SensitiveFieldFlagKey = (typeof SENSITIVE_FIELD_FLAG_KEYS)[number];
export type FieldVisibilityFlags = Readonly<Record<SensitiveFieldFlagKey, boolean>>;
export type TaxBankRedactionMode = 'mask' | 'strip';

export interface RedactSensitiveOptions {
  /**
   * Controls how `canViewTaxAndBankDetails === false` handles tax/bank keys.
   * - `'mask'` (default for JSON DTOs): masks PAN, GSTIN, account number, and IFSC.
   * - `'strip'` (default for tabular exports): omits disallowed tax/bank keys entirely.
   */
  taxBankMode?: TaxBankRedactionMode;
  extraKeyGroups?: Partial<Record<SensitiveFieldFlagKey, readonly string[]>>;
  maxDepth?: number;
}

export interface ExportColumnMeta {
  key: string;
  [prop: string]: unknown;
}

const DEFAULT_MAX_DEPTH = 16;

export const SENSITIVE_FIELD_KEY_GROUPS: Readonly<
  Record<SensitiveFieldFlagKey, readonly string[]>
> = Object.freeze({
  canViewInternalSynopsis: Object.freeze(['internalSynopsis', 'internalNotes', 'strategySynopsis']),
  canViewBillingTotals: Object.freeze([
    'billingTotals',
    'totalBilled',
    'totalBilling',
    'clientBillingTotal',
    'clientBillableAmount',
    'invoiceTotal',
    'grandTotal',
    'taxableSubtotal',
    'subtotal',
    'outstandingAmount',
    'pendingClientPayments',
    'totalPaymentReceived',
    'totalReceived',
    'allocatedAmount',
    'roundOff',
  ]),
  canViewProjectProfitLoss: Object.freeze([
    'projectProfitLoss',
    'profitLoss',
    'accrualProfitLoss',
    'cashProfitLoss',
    'accrualPnl',
    'cashPnl',
    'netProfit',
    'netLoss',
    'netMargin',
    'profitMargin',
    'totalIncome',
    'totalCost',
    'totalExpenses',
  ]),
  canViewCounselFees: Object.freeze([
    'counselFeeAmount',
    'counselFeeAmounts',
    'counselPayableAmount',
    'originalFee',
    'feeSnapshot',
    'counselFeeLines',
    'feeAmounts',
    'counselFees',
    'accruedPayable',
    'counselPayables',
    'totalCounselPayables',
    'feeVersionRates',
  ]),
  canViewTaxAndBankDetails: Object.freeze([
    'pan',
    'gstin',
    'primaryGstin',
    'bankAccountNumber',
    'accountNumber',
    'ifsc',
    'ifscCode',
    'bankAccount',
  ]),
  canViewAuditDiffs: Object.freeze([
    'before',
    'after',
    'beforeSnapshot',
    'afterSnapshot',
    'auditDiff',
    'diff',
  ]),
});

const TAX_BANK_MASKERS = new Map<string, (raw: unknown) => unknown>([
  ['pan', (raw) => (typeof raw === 'string' ? maskPan(raw) : raw)],
  ['gstin', (raw) => (typeof raw === 'string' ? maskGstin(raw) : raw)],
  ['primaryGstin', (raw) => (typeof raw === 'string' ? maskGstin(raw) : raw)],
  ['bankAccountNumber', (raw) => (typeof raw === 'string' ? maskBankAccountNumber(raw) : raw)],
  ['accountNumber', (raw) => (typeof raw === 'string' ? maskBankAccountNumber(raw) : raw)],
  ['ifsc', (raw) => (typeof raw === 'string' ? maskIfscCode(raw) : raw)],
  ['ifscCode', (raw) => (typeof raw === 'string' ? maskIfscCode(raw) : raw)],
]);

/**
 * Least-privilege defaults — all 6 sensitive-field flags `false`.
 */
export function createDefaultFieldVisibilityFlags(): UserFieldVisibility {
  return {
    canViewInternalSynopsis: false,
    canViewBillingTotals: false,
    canViewProjectProfitLoss: false,
    canViewCounselFees: false,
    canViewTaxAndBankDetails: false,
    canViewAuditDiffs: false,
  };
}

/**
 * Full Firm Admin defaults — all 6 sensitive-field flags `true`.
 */
export function createFullFirmAdminFieldVisibilityFlags(): UserFieldVisibility {
  return {
    canViewInternalSynopsis: true,
    canViewBillingTotals: true,
    canViewProjectProfitLoss: true,
    canViewCounselFees: true,
    canViewTaxAndBankDetails: true,
    canViewAuditDiffs: true,
  };
}

/**
 * Deterministically resolves all 6 sensitive-field booleans:
 * - Explicit user-level boolean takes precedence (for both `firmAdmin` and non-`firmAdmin`).
 * - Falls back to `templateDefaults` when present, EXCEPT `canViewAuditDiffs` for non-`firmAdmin`
 *   (`user` | `staff`), which defaults fail-closed to `false` unless explicitly enabled on the user.
 * - Any missing/non-boolean value resolves fail-closed to `false`.
 */
export function resolveEffectiveFieldVisibility(input: {
  userType: UserType;
  templateDefaults?: Partial<UserFieldVisibility> | null;
  userFieldVisibility?: Partial<UserFieldVisibility> | null;
}): FieldVisibilityFlags {
  const { userType, templateDefaults, userFieldVisibility } = input;
  const resolved = createDefaultFieldVisibilityFlags();

  for (const key of SENSITIVE_FIELD_FLAG_KEYS) {
    const userVal = userFieldVisibility?.[key];
    if (typeof userVal === 'boolean') {
      resolved[key] = userVal;
      continue;
    }

    if (key === 'canViewAuditDiffs' && userType !== 'firmAdmin') {
      resolved[key] = false;
      continue;
    }

    const tplVal = templateDefaults?.[key];
    resolved[key] = typeof tplVal === 'boolean' ? tplVal : false;
  }

  return Object.freeze(resolved);
}

/**
 * Masks an Indian PAN keeping only the last 4 characters when length >= 5.
 * Example: `ABCDE1234F` -> `XXXXXX234F`.
 */
export function maskPan(value: string): string;
export function maskPan(value: string | null | undefined): string | null | undefined;
export function maskPan(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  if (trimmed.length < 5) return '****';
  return `${'X'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

/**
 * Masks an Indian GSTIN without exposing the embedded 10-character PAN (positions 2..11).
 * Preserves at most the 2-char state prefix and last 3 entity/checksum chars.
 * Example: `27ABCDE1234F1Z5` -> `27XXXXXXXXXX1Z5`.
 */
export function maskGstin(value: string): string;
export function maskGstin(value: string | null | undefined): string | null | undefined;
export function maskGstin(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  if (trimmed.length < 8) return '****';
  return `${trimmed.slice(0, 2)}${'X'.repeat(trimmed.length - 5)}${trimmed.slice(-3)}`;
}

/**
 * Masks a bank account number preserving strictly the last 4 characters.
 * Example: `123456789012` -> `********9012`.
 */
export function maskBankAccountNumber(value: string): string;
export function maskBankAccountNumber(value: string | null | undefined): string | null | undefined;
export function maskBankAccountNumber(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  if (trimmed.length <= 4) return '****';
  return `${'*'.repeat(trimmed.length - 4)}${trimmed.slice(-4)}`;
}

/**
 * Masks an IFSC code keeping the 4-char bank prefix and masking the branch suffix.
 * Example: `HDFC0001234` -> `HDFC*******`.
 */
export function maskIfscCode(value: string): string;
export function maskIfscCode(value: string | null | undefined): string | null | undefined;
export function maskIfscCode(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  if (trimmed.length <= 4) return '****';
  return `${trimmed.slice(0, 4)}${'*'.repeat(trimmed.length - 4)}`;
}

function isBsonOrBinaryLeaf(value: object): boolean {
  if (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer
  ) {
    return true;
  }
  const maybeBson = value as { _bsontype?: unknown };
  return typeof maybeBson._bsontype === 'string';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if (isBsonOrBinaryLeaf(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

interface CompiledRedactionPolicy {
  strippedKeys: Set<string>;
  taxBankMode: TaxBankRedactionMode;
  maskTaxBank: boolean;
  maxDepth: number;
}

function compilePolicy(
  flags: FieldVisibilityFlags,
  options: RedactSensitiveOptions | undefined,
  defaultTaxBankMode: TaxBankRedactionMode,
): CompiledRedactionPolicy {
  const taxBankMode = options?.taxBankMode ?? defaultTaxBankMode;
  const strippedKeys = new Set<string>();

  for (const flagKey of SENSITIVE_FIELD_FLAG_KEYS) {
    if (flags[flagKey]) continue;
    if (flagKey === 'canViewTaxAndBankDetails' && taxBankMode === 'mask') {
      continue;
    }

    for (const fieldKey of SENSITIVE_FIELD_KEY_GROUPS[flagKey]) {
      strippedKeys.add(fieldKey);
    }
    const extraKeys = options?.extraKeyGroups?.[flagKey];
    if (extraKeys) {
      for (const extraKey of extraKeys) {
        strippedKeys.add(extraKey);
      }
    }
  }

  return {
    strippedKeys,
    taxBankMode,
    maskTaxBank: !flags.canViewTaxAndBankDetails && taxBankMode === 'mask',
    maxDepth: options?.maxDepth ?? DEFAULT_MAX_DEPTH,
  };
}

function maskBankAccountObject(
  value: Record<string, unknown>,
  policy: CompiledRedactionPolicy,
  seen: WeakSet<object>,
  depth: number,
): Record<string, unknown> {
  if (seen.has(value) || depth > policy.maxDepth) {
    return {};
  }
  seen.add(value);
  const output: Record<string, unknown> = {};
  try {
    for (const [key, entry] of Object.entries(value)) {
      if (policy.strippedKeys.has(key)) continue;
      const masker = TAX_BANK_MASKERS.get(key);
      if (masker && typeof entry === 'string') {
        output[key] = masker(entry);
        continue;
      }
      if (key === 'accountNo' || key === 'accNumber') {
        output[key] = typeof entry === 'string' ? maskBankAccountNumber(entry) : entry;
        continue;
      }
      if (
        typeof entry === 'string' &&
        key.toLowerCase().includes('account') &&
        /\d{5,}/.test(entry)
      ) {
        output[key] = maskBankAccountNumber(entry);
        continue;
      }
      output[key] = redactValue(entry, policy, seen, depth + 1);
    }
  } finally {
    seen.delete(value);
  }
  return output;
}

function redactValue(
  value: unknown,
  policy: CompiledRedactionPolicy,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (isBsonOrBinaryLeaf(value)) {
    return value;
  }

  if (depth > policy.maxDepth) {
    return undefined;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }

  if (Array.isArray(value)) {
    seen.add(value);
    try {
      const next: unknown[] = [];
      for (const item of value) {
        const redactedItem = redactValue(item, policy, seen, depth + 1);
        if (redactedItem !== undefined) {
          next.push(redactedItem);
        }
      }
      return next;
    } finally {
      seen.delete(value);
    }
  }

  if (!isPlainRecord(value)) {
    return value;
  }

  seen.add(value);
  const output: Record<string, unknown> = {};
  try {
    for (const [key, entry] of Object.entries(value)) {
      if (policy.strippedKeys.has(key)) {
        continue;
      }

      if (policy.maskTaxBank) {
        if (key === 'bankAccount' && isPlainRecord(entry)) {
          output[key] = maskBankAccountObject(entry, policy, seen, depth + 1);
          continue;
        }
        const masker = TAX_BANK_MASKERS.get(key);
        if (masker && typeof entry === 'string') {
          output[key] = masker(entry);
          continue;
        }
      }

      const redactedEntry = redactValue(entry, policy, seen, depth + 1);
      if (redactedEntry !== undefined) {
        output[key] = redactedEntry;
      }
    }
  } finally {
    seen.delete(value);
  }

  return output;
}

/**
 * Pure, immutable, recursive server-side sensitive field redactor (`RBAC-007`).
 * Never mutates the input payload; preserves `Date`, `RegExp`, `ObjectId`,
 * `Decimal128`, and binary leaves; guards against circular references and
 * excessive nesting depth fail-closed.
 */
export function redactSensitiveFields<T>(
  payload: T,
  flags: FieldVisibilityFlags,
  options?: RedactSensitiveOptions,
): Partial<T> {
  const policy = compilePolicy(flags, options, 'mask');
  return redactValue(payload, policy, new WeakSet<object>(), 0) as Partial<T>;
}

/**
 * Redacts every DTO inside a list without mutating the source array or items.
 */
export function redactSensitiveList<T>(
  items: readonly T[],
  flags: FieldVisibilityFlags,
  options?: RedactSensitiveOptions,
): Partial<T>[] {
  const policy = compilePolicy(flags, options, 'mask');
  return items.map((item) => redactValue(item, policy, new WeakSet<object>(), 0) as Partial<T>);
}

/**
 * Filters tabular export column definitions (PDF / Excel) removing any column
 * disallowed by the caller's resolved `FieldVisibilityFlags`.
 * Defaults `taxBankMode` to `'strip'` so raw PAN/GSTIN/bank columns are omitted
 * unless the caller explicitly requests `'mask'`.
 */
export function filterExportColumns<T extends ExportColumnMeta>(
  columns: readonly T[],
  flags: FieldVisibilityFlags,
  options?: RedactSensitiveOptions,
): T[] {
  const policy = compilePolicy(flags, options, 'strip');
  return columns.filter((col) => !policy.strippedKeys.has(col.key));
}

/**
 * Redacts tabular export rows (PDF / Excel) stripping disallowed fields cleanly.
 * Defaults `taxBankMode` to `'strip'`. Pass `{ taxBankMode: 'mask' }` to emit
 * masked tax/bank values instead of omitting those columns.
 */
export function redactExportRows<T extends Record<string, unknown>>(
  rows: readonly T[],
  flags: FieldVisibilityFlags,
  options?: RedactSensitiveOptions,
): Partial<T>[] {
  const policy = compilePolicy(flags, options, 'strip');
  return rows.map((row) => redactValue(row, policy, new WeakSet<object>(), 0) as Partial<T>);
}
