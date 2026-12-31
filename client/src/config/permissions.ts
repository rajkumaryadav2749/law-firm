/**
 * Frontend-only mirror of the canonical 16 modules × 6 actions contract locked in
 * `docs/04-personas-access-matrix-and-journeys.md` Section B.
 * Strictly zero imports from `server/` (ADR-001).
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
}

export const PERMISSION_ACTION_LABELS: Readonly<Record<PermissionActionCode, string>> =
  Object.freeze({
    VIEW: 'View',
    ADD: 'Add',
    EDIT: 'Edit',
    DELETE: 'Delete',
    APPROVE: 'Approve',
    EXPORT: 'Export',
  });

export const PERMISSION_MODULE_META: Readonly<Record<PermissionModuleCode, PermissionModuleMeta>> =
  Object.freeze({
    FIRM_MASTER: {
      order: 1,
      label: 'Firm Master',
      description: 'Firm profile, settings, FY numbering, and flags.',
    },
    SHARED_DIRECTORY: {
      order: 2,
      label: 'Shared Directory',
      description: 'Global shared clients, cases, and change requests.',
    },
    CLIENT_MASTER: {
      order: 3,
      label: 'Client Master',
      description: 'Firm-private client profiles and overrides.',
    },
    COUNSEL_MASTER: {
      order: 4,
      label: 'Counsel Master',
      description: 'Counsel profiles and W.E.F. fee schedules.',
    },
    PROJECT_MASTER: {
      order: 5,
      label: 'Project Master',
      description: 'Projects, shares, counsels, and related links.',
    },
    COURT_TRANSACTIONS: {
      order: 6,
      label: 'Court Transactions',
      description: 'Hearings, judge mapping, dual synopsis, cause list.',
    },
    COUNSEL_TRANSACTIONS: {
      order: 7,
      label: 'Counsel Transactions',
      description: 'Conferences across chamber, court, online, phone.',
    },
    DRAFTING: {
      order: 8,
      label: 'Drafting',
      description: 'Drafting and settling tasks (1x/2x/3x).',
    },
    EXPENSES: {
      order: 9,
      label: 'Expenses',
      description: 'Project-linked expenses (single settlement).',
    },
    CLIENT_BILLING: {
      order: 10,
      label: 'Client Billing',
      description: 'Billable activities, GST/RCM invoices, credit notes.',
    },
    COUNSEL_PAYMENTS: {
      order: 11,
      label: 'Counsel Payments',
      description: 'Accrued counsel payable snapshots and adjustments.',
    },
    PAYMENT_RECEIVE: {
      order: 12,
      label: 'Payment Receive',
      description: 'Client receipts, TDS, allocations, and refunds.',
    },
    PAYMENT_PAY: {
      order: 13,
      label: 'Payment Pay',
      description: 'Counsel payouts (hard-blocked for staff panel).',
    },
    REPORTS_LEDGERS: {
      order: 14,
      label: 'Reports & Ledgers',
      description: 'Ledgers, journals, Dual P&L, and reports.',
    },
    USER_STAFF_MANAGEMENT: {
      order: 15,
      label: 'User & Staff Management',
      description: 'Firm accounts, role templates, and assignments.',
    },
    DOCUMENTS: {
      order: 16,
      label: 'Documents',
      description: 'Append-only versioned files in private storage.',
    },
  });

/**
 * Exact 96-cell applicability truth table (`80` `'toggle'`, `16` `'na'`).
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

export function isActionApplicable(
  module: PermissionModuleCode,
  action: PermissionActionCode,
): boolean {
  return PERMISSION_APPLICABILITY_MATRIX[module][action] === 'toggle';
}

export function getApplicableActionsForModule(
  module: PermissionModuleCode,
): PermissionActionCode[] {
  return PERMISSION_ACTIONS.filter((action) => isActionApplicable(module, action));
}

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

export type ResolvedCellSource =
  'notApplicable' | 'panelCeiling' | 'userDenyOverride' | 'userAllowOverride' | 'template';

export interface ResolvedPermissionCell {
  allowed: boolean;
  source: ResolvedCellSource;
}

export type ResolvedPermissionMatrix = Record<
  PermissionModuleCode,
  Record<PermissionActionCode, ResolvedPermissionCell>
>;

/**
 * Canonical 6 sensitive-field visibility flags (`docs/04` Sec. C Step 8, `RBAC-007`).
 */
export interface FieldVisibilityFlags {
  canViewInternalSynopsis: boolean;
  canViewBillingTotals: boolean;
  canViewProjectProfitLoss: boolean;
  canViewCounselFees: boolean;
  canViewTaxAndBankDetails: boolean;
  canViewAuditDiffs: boolean;
}

export type SensitiveFieldFlagKey = keyof FieldVisibilityFlags;

export interface SensitiveFieldFlagMeta {
  key: SensitiveFieldFlagKey;
  label: string;
  description: string;
  defaultAudience: string;
}

export const SENSITIVE_FIELD_FLAGS: readonly SensitiveFieldFlagMeta[] = Object.freeze([
  {
    key: 'canViewInternalSynopsis',
    label: 'Internal Synopsis & Notes',
    description:
      'View internal litigation strategy, internal hearing/conference synopses, and private notes.',
    defaultAudience: 'Firm Admin, Associates (default ON); Staff & Accountant (default OFF).',
  },
  {
    key: 'canViewBillingTotals',
    label: 'Client Billing Totals',
    description:
      'View taxable subtotals, invoice grand totals, round-off, outstanding dues, and receipts.',
    defaultAudience: 'Firm Admin & Accountant (default ON); Staff & Juniors (default OFF).',
  },
  {
    key: 'canViewProjectProfitLoss',
    label: 'Project Profit / Loss',
    description: 'View Accrual & Cash P&L figures, net profit/margin, and total cost summaries.',
    defaultAudience: 'Firm Admin & Accountant (default ON); Associates & Staff (default OFF).',
  },
  {
    key: 'canViewCounselFees',
    label: 'Counsel Fees & Rates',
    description:
      'View counsel payable amounts, fee snapshots, W.E.F. rates, and accrued counsel payables.',
    defaultAudience: 'Firm Admin & Accountant (default ON); Associates & Staff (default OFF).',
  },
  {
    key: 'canViewTaxAndBankDetails',
    label: 'Tax & Bank Details (Unmasked)',
    description:
      'View unmasked PAN, GSTIN, bank account numbers, and IFSC codes instead of masked values.',
    defaultAudience: 'Firm Admin & Accountant (default ON); others receive masked values.',
  },
  {
    key: 'canViewAuditDiffs',
    label: 'Audit Before / After Diffs',
    description:
      'Inspect redacted before/after snapshot diffs on audit records (zero IP/device tracked).',
    defaultAudience: 'Firm Admin only (default OFF for all non-admin roles).',
  },
]);

export function createDefaultFieldVisibilityFlags(): FieldVisibilityFlags {
  return {
    canViewInternalSynopsis: false,
    canViewBillingTotals: false,
    canViewProjectProfitLoss: false,
    canViewCounselFees: false,
    canViewTaxAndBankDetails: false,
    canViewAuditDiffs: false,
  };
}

export function countGrantedMatrixCells(matrix: PermissionMatrix): number {
  let count = 0;
  for (const mod of PERMISSION_MODULES) {
    for (const action of PERMISSION_ACTIONS) {
      if (isActionApplicable(mod, action) && matrix[mod][action]) {
        count += 1;
      }
    }
  }
  return count;
}

export function countVisibleSensitiveFields(flags: FieldVisibilityFlags): number {
  let count = 0;
  for (const meta of SENSITIVE_FIELD_FLAGS) {
    if (flags[meta.key]) count += 1;
  }
  return count;
}
