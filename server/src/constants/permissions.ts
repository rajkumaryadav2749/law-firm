import type { UserType } from '@/constants/enums.js';
import { ERROR_CODES } from '@/constants/errorCodes.js';
import type { UserFieldVisibility } from '@/models/access/user.model.js';
import { AppError } from '@/utils/appError.js';

/**
 * Canonical 16 module codes × 6 action codes locked by
 * `docs/04-personas-access-matrix-and-journeys.md` Section B.
 * Exact parity mirrored (without cross-imports) in `client/src/config/permissions.ts`.
 */
export const PERMISSION_MODULES = [
  'FIRM_MASTER',
  'SHARED_DIRECTORY',
  'CLIENT_MASTER',
  'COUNSEL_MASTER',
  'PROJECT_MASTER',
  'COURT_TRANSACTIONS',
  'COUNSEL_TRANSACTIONS',
  'DRAFTING',
  'EXPENSES',
  'CLIENT_BILLING',
  'COUNSEL_PAYMENTS',
  'PAYMENT_RECEIVE',
  'PAYMENT_PAY',
  'REPORTS_LEDGERS',
  'USER_STAFF_MANAGEMENT',
  'DOCUMENTS',
] as const;

export type PermissionModuleCode = (typeof PERMISSION_MODULES)[number];

export const PERMISSION_ACTIONS = ['VIEW', 'ADD', 'EDIT', 'DELETE', 'APPROVE', 'EXPORT'] as const;

export type PermissionActionCode = (typeof PERMISSION_ACTIONS)[number];

export type PermissionCellApplicability = 'toggle' | 'na';

export type ModulePermissionSet = Record<PermissionActionCode, boolean>;
export type PermissionMatrix = Record<PermissionModuleCode, ModulePermissionSet>;

export type PermissionOverrideValue = boolean | null;
export type PermissionOverrides = Partial<
  Record<PermissionModuleCode, Partial<Record<PermissionActionCode, PermissionOverrideValue>>>
>;

export interface PermissionModuleMeta {
  order: number;
  label: string;
  description: string;
  applicabilityNote: string;
}

export const PERMISSION_MODULE_META: Readonly<Record<PermissionModuleCode, PermissionModuleMeta>> =
  Object.freeze({
    FIRM_MASTER: {
      order: 1,
      label: 'Firm Master',
      description: 'Firm profile, settings, FY numbering prefixes, and approval/privacy flags.',
      applicabilityNote: 'One firm profile created by Super Admin (ADD/DELETE/APPROVE N/A).',
    },
    SHARED_DIRECTORY: {
      order: 2,
      label: 'Shared Directory',
      description: 'Global shared clients, shared cases, and Firm Admin change requests.',
      applicabilityNote:
        'Global edits, archives, and approvals belong solely to Super Admin (RC-07).',
    },
    CLIENT_MASTER: {
      order: 3,
      label: 'Client Master',
      description: 'Firm-private client profiles, internal codes, and contact/billing overrides.',
      applicabilityNote: 'No approval workflow on client profiles (APPROVE N/A).',
    },
    COUNSEL_MASTER: {
      order: 4,
      label: 'Counsel Master',
      description: 'Counsel profiles and W.E.F. versioned fee schedules (6 locked heads).',
      applicabilityNote: 'APPROVE governs Counsel Fee Override approval (C22-05, default ON).',
    },
    PROJECT_MASTER: {
      order: 5,
      label: 'Project Master',
      description: 'Projects, primary client shares, counsel links, and related matters.',
      applicabilityNote: 'Project lifecycle governed by status permissions (APPROVE N/A).',
    },
    COURT_TRANSACTIONS: {
      order: 6,
      label: 'Court Transactions',
      description: 'Hearing records, judge mapping, dual synopsis, and cause list feed.',
      applicabilityNote: 'APPROVE governs Client Synopsis approval (D-06).',
    },
    COUNSEL_TRANSACTIONS: {
      order: 7,
      label: 'Counsel Transactions',
      description: 'Conferences across chamber, court, online, phone, or other modes.',
      applicabilityNote: 'No separate approval gate (fee overrides use COUNSEL_MASTER:APPROVE).',
    },
    DRAFTING: {
      order: 8,
      label: 'Drafting',
      description: 'Drafting and settling tasks with 1x/2x/3x fee multipliers.',
      applicabilityNote: 'Workflow states managed by authorized users (APPROVE N/A).',
    },
    EXPENSES: {
      order: 9,
      label: 'Expenses',
      description: 'Project-linked expenses with single-payment settlement.',
      applicabilityNote: 'APPROVE active only when expenseRequiresApproval is true (RC-01).',
    },
    CLIENT_BILLING: {
      order: 10,
      label: 'Client Billing',
      description: 'Billable activities, single-project GST/RCM invoices, and credit notes.',
      applicabilityNote: 'APPROVE covers Invoice Finalization and Credit Notes (C22-05).',
    },
    COUNSEL_PAYMENTS: {
      order: 11,
      label: 'Counsel Payments',
      description: 'Accrued counsel payable snapshots, adjustments, and reversals.',
      applicabilityNote: 'APPROVE covers counsel payable adjustments/reversals.',
    },
    PAYMENT_RECEIVE: {
      order: 12,
      label: 'Payment Receive',
      description: 'Client receipts, TDS, multi-invoice allocations, and refunds.',
      applicabilityNote: 'APPROVE covers receipt refund/reversal/adjustment approval.',
    },
    PAYMENT_PAY: {
      order: 13,
      label: 'Payment Pay',
      description: 'Counsel installment payouts capped at accrued payable.',
      applicabilityNote: 'APPROVE covers payout approval/reversal; hard-blocked for staff panel.',
    },
    REPORTS_LEDGERS: {
      order: 14,
      label: 'Reports & Ledgers',
      description: 'Dynamic opening balance ledgers, journals, Dual P&L, and reports.',
      applicabilityNote: 'Read/export-only analytical surfaces (ADD/EDIT/DELETE/APPROVE N/A).',
    },
    USER_STAFF_MANAGEMENT: {
      order: 15,
      label: 'User & Staff Management',
      description: 'Firm user accounts, role templates, overrides, and project assignments.',
      applicabilityNote: 'Restricted to firmAdmin panel ceiling (APPROVE N/A).',
    },
    DOCUMENTS: {
      order: 16,
      label: 'Documents',
      description: 'Append-only versioned files stored in private object storage.',
      applicabilityNote: 'EDIT=metadata/visibility, DELETE=soft-archive, EXPORT=download.',
    },
  });

/**
 * Exact 96-cell applicability truth table (`80` `'toggle'`, `16` `'na'`).
 * Verified 1-to-1 against `docs/04-personas-access-matrix-and-journeys.md` Section B.2.
 */
export const PERMISSION_APPLICABILITY_MATRIX: Readonly<
  Record<PermissionModuleCode, Readonly<Record<PermissionActionCode, PermissionCellApplicability>>>
> = Object.freeze({
  FIRM_MASTER: Object.freeze({
    VIEW: 'toggle',
    ADD: 'na',
    EDIT: 'toggle',
    DELETE: 'na',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  SHARED_DIRECTORY: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'na',
    DELETE: 'na',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  CLIENT_MASTER: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  COUNSEL_MASTER: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  PROJECT_MASTER: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  COURT_TRANSACTIONS: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  COUNSEL_TRANSACTIONS: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  DRAFTING: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  EXPENSES: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  CLIENT_BILLING: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  COUNSEL_PAYMENTS: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  PAYMENT_RECEIVE: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  PAYMENT_PAY: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'toggle',
    EXPORT: 'toggle',
  }),
  REPORTS_LEDGERS: Object.freeze({
    VIEW: 'toggle',
    ADD: 'na',
    EDIT: 'na',
    DELETE: 'na',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  USER_STAFF_MANAGEMENT: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
  DOCUMENTS: Object.freeze({
    VIEW: 'toggle',
    ADD: 'toggle',
    EDIT: 'toggle',
    DELETE: 'toggle',
    APPROVE: 'na',
    EXPORT: 'toggle',
  }),
});

const MODULE_SET = new Set<string>(PERMISSION_MODULES);
const ACTION_SET = new Set<string>(PERMISSION_ACTIONS);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

export function isPermissionModuleCode(value: string): value is PermissionModuleCode {
  return MODULE_SET.has(value);
}

export function isPermissionActionCode(value: string): value is PermissionActionCode {
  return ACTION_SET.has(value);
}

export function isActionApplicable(
  module: PermissionModuleCode,
  action: PermissionActionCode,
): boolean {
  return PERMISSION_APPLICABILITY_MATRIX[module][action] === 'toggle';
}

export function assertActionApplicable(
  module: PermissionModuleCode,
  action: PermissionActionCode,
): void {
  if (!isActionApplicable(module, action)) {
    throw AppError.forbidden(
      `Action "${action}" is not applicable for module "${module}"`,
      ERROR_CODES.ACTION_NOT_APPLICABLE,
    );
  }
}

export function getApplicableActionsForModule(
  module: PermissionModuleCode,
): PermissionActionCode[] {
  return PERMISSION_ACTIONS.filter((action) => isActionApplicable(module, action));
}

export function getNonApplicableCells(): Array<[PermissionModuleCode, PermissionActionCode]> {
  const cells: Array<[PermissionModuleCode, PermissionActionCode]> = [];
  for (const mod of PERMISSION_MODULES) {
    for (const action of PERMISSION_ACTIONS) {
      if (!isActionApplicable(mod, action)) {
        cells.push([mod, action]);
      }
    }
  }
  return cells;
}

/**
 * Returns a fresh deep-cloned 16×6 permission matrix with every cell set to `false`.
 */
export function createEmptyPermissionMatrix(): PermissionMatrix {
  const matrix = {} as PermissionMatrix;
  for (const mod of PERMISSION_MODULES) {
    matrix[mod] = {
      VIEW: false,
      ADD: false,
      EDIT: false,
      DELETE: false,
      APPROVE: false,
      EXPORT: false,
    };
  }
  return matrix;
}

function buildMatrixFromGrants(
  grants: Partial<Record<PermissionModuleCode, readonly PermissionActionCode[]>>,
): PermissionMatrix {
  const matrix = createEmptyPermissionMatrix();
  for (const mod of PERMISSION_MODULES) {
    const actions = grants[mod];
    if (!actions) continue;
    for (const action of actions) {
      assertActionApplicable(mod, action);
      matrix[mod][action] = true;
    }
  }
  return matrix;
}

function buildFullApplicableMatrix(): PermissionMatrix {
  const matrix = createEmptyPermissionMatrix();
  for (const mod of PERMISSION_MODULES) {
    for (const action of PERMISSION_ACTIONS) {
      matrix[mod][action] = isActionApplicable(mod, action);
    }
  }
  return matrix;
}

/**
 * Validates a complete 16×6 permission matrix:
 * - Rejects unknown/missing modules or actions (`400 VALIDATION_ERROR`)
 * - Rejects non-boolean cells (`400 VALIDATION_ERROR`)
 * - Rejects ANY `'na'` cell set to `true` (`403 ACTION_NOT_APPLICABLE`, `RBAC-006`)
 */
export function validatePermissionMatrix(input: unknown): PermissionMatrix {
  if (!isPlainRecord(input)) {
    throw AppError.validationError('Permission matrix must be an object');
  }

  for (const key of Object.keys(input)) {
    if (!isPermissionModuleCode(key)) {
      throw AppError.validationError(`Unknown permission module "${key}"`);
    }
  }

  const normalized = createEmptyPermissionMatrix();

  for (const mod of PERMISSION_MODULES) {
    const row = input[mod];
    if (!isPlainRecord(row)) {
      throw AppError.validationError(`Missing permission row for module "${mod}"`);
    }
    for (const actionKey of Object.keys(row)) {
      if (!isPermissionActionCode(actionKey)) {
        throw AppError.validationError(`Unknown action "${actionKey}" in module "${mod}"`);
      }
    }
    for (const action of PERMISSION_ACTIONS) {
      const value = row[action];
      if (typeof value !== 'boolean') {
        throw AppError.validationError(`Permission value for "${mod}.${action}" must be a boolean`);
      }
      if (value && !isActionApplicable(mod, action)) {
        throw AppError.forbidden(
          `Action "${action}" is not applicable for module "${mod}" and cannot be enabled`,
          ERROR_CODES.ACTION_NOT_APPLICABLE,
        );
      }
      normalized[mod][action] = isActionApplicable(mod, action) ? value : false;
    }
  }

  return normalized;
}

/**
 * Validates partial per-user permission overrides:
 * - Rejects unknown modules/actions (`400 VALIDATION_ERROR`)
 * - Permits `boolean | null` values (`null` resets to template inheritance)
 * - Rejects setting ANY `'na'` cell to `true` (`403 ACTION_NOT_APPLICABLE`)
 */
export function validatePermissionOverrides(input: unknown): PermissionOverrides {
  if (!isPlainRecord(input)) {
    throw AppError.validationError('Permission overrides must be an object');
  }

  const normalized: PermissionOverrides = {};

  for (const [modKey, rawRow] of Object.entries(input)) {
    if (!isPermissionModuleCode(modKey)) {
      throw AppError.validationError(`Unknown permission module "${modKey}"`);
    }
    if (!isPlainRecord(rawRow)) {
      throw AppError.validationError(`Override row for module "${modKey}" must be an object`);
    }

    const row: Partial<Record<PermissionActionCode, PermissionOverrideValue>> = {};
    for (const [actionKey, rawVal] of Object.entries(rawRow)) {
      if (!isPermissionActionCode(actionKey)) {
        throw AppError.validationError(`Unknown action "${actionKey}" in module "${modKey}"`);
      }
      if (rawVal === undefined) {
        continue;
      }
      if (rawVal !== null && typeof rawVal !== 'boolean') {
        throw AppError.validationError(
          `Override value for "${modKey}.${actionKey}" must be boolean or null`,
        );
      }
      if (rawVal === true && !isActionApplicable(modKey, actionKey)) {
        throw AppError.forbidden(
          `Action "${actionKey}" is not applicable for module "${modKey}" and cannot be enabled`,
          ERROR_CODES.ACTION_NOT_APPLICABLE,
        );
      }
      row[actionKey] = rawVal;
    }

    if (Object.keys(row).length > 0) {
      normalized[modKey] = row;
    }
  }

  return normalized;
}

/**
 * Normalizes a partial matrix onto a complete 16×6 matrix with all `'na'` cells
 * guaranteed `false`. Still throws `403 ACTION_NOT_APPLICABLE` if an explicit
 * `true` is supplied for any `'na'` cell (never silently swallows an `N/A` grant).
 */
export function sanitizePermissionMatrixForStorage(partial: unknown): PermissionMatrix {
  if (!isPlainRecord(partial)) {
    throw AppError.validationError('Permission matrix input must be an object');
  }

  const normalized = createEmptyPermissionMatrix();

  for (const [modKey, rawRow] of Object.entries(partial)) {
    if (!isPermissionModuleCode(modKey)) {
      throw AppError.validationError(`Unknown permission module "${modKey}"`);
    }
    if (!isPlainRecord(rawRow)) {
      throw AppError.validationError(`Permission row for module "${modKey}" must be an object`);
    }
    for (const [actionKey, rawVal] of Object.entries(rawRow)) {
      if (!isPermissionActionCode(actionKey)) {
        throw AppError.validationError(`Unknown action "${actionKey}" in module "${modKey}"`);
      }
      if (rawVal === undefined) {
        continue;
      }
      if (typeof rawVal !== 'boolean') {
        throw AppError.validationError(
          `Permission value for "${modKey}.${actionKey}" must be a boolean`,
        );
      }
      if (rawVal && !isActionApplicable(modKey, actionKey)) {
        throw AppError.forbidden(
          `Action "${actionKey}" is not applicable for module "${modKey}" and cannot be enabled`,
          ERROR_CODES.ACTION_NOT_APPLICABLE,
        );
      }
      normalized[modKey][actionKey] = isActionApplicable(modKey, actionKey) ? rawVal : false;
    }
  }

  return normalized;
}

export interface StarterRoleTemplatePreset {
  key: 'firmAdmin' | 'seniorAssociate' | 'juniorAssociate' | 'accountant' | 'courtClerk';
  name: string;
  description: string;
  targetUserType: UserType;
  projectScopePolicy: 'allFirmProjects' | 'assignedOnly';
  isSystemDefault: true;
  policyHoldTag: 'D-05';
  permissions: PermissionMatrix;
  fieldVisibilityDefaults: UserFieldVisibility;
}

/**
 * 5 least-privilege starter role template presets aligned strictly to
 * `docs/04-personas-access-matrix-and-journeys.md` Section B.3.
 * Tagged `D-05` — subject to Firm Admin customization and formal client sign-off.
 */
export const STARTER_ROLE_TEMPLATE_PRESETS: readonly StarterRoleTemplatePreset[] = Object.freeze([
  {
    key: 'firmAdmin',
    name: 'Firm Admin',
    description: 'Full single-firm access across all 80 applicable module/action toggles.',
    targetUserType: 'firmAdmin',
    projectScopePolicy: 'allFirmProjects',
    isSystemDefault: true,
    policyHoldTag: 'D-05',
    permissions: buildFullApplicableMatrix(),
    fieldVisibilityDefaults: {
      canViewInternalSynopsis: true,
      canViewBillingTotals: true,
      canViewProjectProfitLoss: true,
      canViewCounselFees: true,
      canViewTaxAndBankDetails: true,
      canViewAuditDiffs: true,
    },
  },
  {
    key: 'seniorAssociate',
    name: 'Senior Associate',
    description:
      'Assigned-project lead handling hearings, synopsis approvals, conferences, and drafting.',
    targetUserType: 'user',
    projectScopePolicy: 'assignedOnly',
    isSystemDefault: true,
    policyHoldTag: 'D-05',
    permissions: buildMatrixFromGrants({
      SHARED_DIRECTORY: ['VIEW', 'ADD'],
      CLIENT_MASTER: ['VIEW'],
      COUNSEL_MASTER: ['VIEW'],
      PROJECT_MASTER: ['VIEW', 'EDIT'],
      COURT_TRANSACTIONS: ['VIEW', 'ADD', 'EDIT', 'APPROVE', 'EXPORT'],
      COUNSEL_TRANSACTIONS: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
      DRAFTING: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
      EXPENSES: ['VIEW', 'ADD'],
      CLIENT_BILLING: ['VIEW'],
      REPORTS_LEDGERS: ['VIEW', 'EXPORT'],
      DOCUMENTS: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
    }),
    fieldVisibilityDefaults: {
      canViewInternalSynopsis: true,
      canViewBillingTotals: false,
      canViewProjectProfitLoss: false,
      canViewCounselFees: false,
      canViewTaxAndBankDetails: false,
      canViewAuditDiffs: false,
    },
  },
  {
    key: 'juniorAssociate',
    name: 'Junior Associate',
    description:
      'Assigned-project entry access (creator edit exception applies per L-08 before lock).',
    targetUserType: 'user',
    projectScopePolicy: 'assignedOnly',
    isSystemDefault: true,
    policyHoldTag: 'D-05',
    permissions: buildMatrixFromGrants({
      SHARED_DIRECTORY: ['VIEW', 'ADD'],
      CLIENT_MASTER: ['VIEW'],
      COUNSEL_MASTER: ['VIEW'],
      PROJECT_MASTER: ['VIEW'],
      COURT_TRANSACTIONS: ['VIEW', 'ADD'],
      COUNSEL_TRANSACTIONS: ['VIEW', 'ADD'],
      DRAFTING: ['VIEW', 'ADD'],
      EXPENSES: ['VIEW', 'ADD'],
      REPORTS_LEDGERS: ['VIEW'],
      DOCUMENTS: ['VIEW', 'ADD', 'EXPORT'],
    }),
    fieldVisibilityDefaults: {
      canViewInternalSynopsis: true,
      canViewBillingTotals: false,
      canViewProjectProfitLoss: false,
      canViewCounselFees: false,
      canViewTaxAndBankDetails: false,
      canViewAuditDiffs: false,
    },
  },
  {
    key: 'accountant',
    name: 'Accountant',
    description: 'Finance, billing, receivables, payables, expenses, and financial reporting.',
    targetUserType: 'user',
    projectScopePolicy: 'assignedOnly',
    isSystemDefault: true,
    policyHoldTag: 'D-05',
    permissions: buildMatrixFromGrants({
      FIRM_MASTER: ['VIEW'],
      SHARED_DIRECTORY: ['VIEW'],
      CLIENT_MASTER: ['VIEW', 'EXPORT'],
      COUNSEL_MASTER: ['VIEW', 'EXPORT'],
      PROJECT_MASTER: ['VIEW'],
      COURT_TRANSACTIONS: ['VIEW'],
      COUNSEL_TRANSACTIONS: ['VIEW'],
      DRAFTING: ['VIEW'],
      EXPENSES: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
      CLIENT_BILLING: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
      COUNSEL_PAYMENTS: ['VIEW', 'ADD', 'EDIT', 'EXPORT'],
      PAYMENT_RECEIVE: ['VIEW', 'ADD', 'EXPORT'],
      PAYMENT_PAY: ['VIEW', 'ADD', 'EXPORT'],
      REPORTS_LEDGERS: ['VIEW', 'EXPORT'],
      DOCUMENTS: ['VIEW', 'ADD', 'EXPORT'],
    }),
    fieldVisibilityDefaults: {
      canViewInternalSynopsis: false,
      canViewBillingTotals: true,
      canViewProjectProfitLoss: true,
      canViewCounselFees: true,
      canViewTaxAndBankDetails: true,
      canViewAuditDiffs: false,
    },
  },
  {
    key: 'courtClerk',
    name: 'Court Clerk',
    description:
      'Assigned-project operational entry. PAYMENT_PAY and USER_STAFF_MANAGEMENT hard-blocked.',
    targetUserType: 'staff',
    projectScopePolicy: 'assignedOnly',
    isSystemDefault: true,
    policyHoldTag: 'D-05',
    permissions: buildMatrixFromGrants({
      SHARED_DIRECTORY: ['VIEW', 'ADD'],
      CLIENT_MASTER: ['VIEW'],
      COUNSEL_MASTER: ['VIEW'],
      PROJECT_MASTER: ['VIEW'],
      COURT_TRANSACTIONS: ['VIEW', 'ADD'],
      COUNSEL_TRANSACTIONS: ['VIEW', 'ADD'],
      DRAFTING: ['VIEW', 'ADD'],
      EXPENSES: ['VIEW', 'ADD'],
      REPORTS_LEDGERS: ['VIEW'],
      DOCUMENTS: ['VIEW', 'ADD', 'EXPORT'],
    }),
    fieldVisibilityDefaults: {
      canViewInternalSynopsis: false,
      canViewBillingTotals: false,
      canViewProjectProfitLoss: false,
      canViewCounselFees: false,
      canViewTaxAndBankDetails: false,
      canViewAuditDiffs: false,
    },
  },
]);
