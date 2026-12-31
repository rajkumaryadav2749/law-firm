import { z } from 'zod';

import {
  isActionApplicable,
  PERMISSION_ACTION_LABELS,
  PERMISSION_MODULE_META,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/config/permissions';

export const PROJECT_ASSIGNMENT_ROLES = ['caseManager', 'associate', 'clerk'] as const;
export type ProjectAssignmentRole = (typeof PROJECT_ASSIGNMENT_ROLES)[number];

export const PROJECT_ASSIGNMENT_ROLE_LABELS: Readonly<Record<ProjectAssignmentRole, string>> =
  Object.freeze({
    caseManager: 'Case Manager',
    associate: 'Associate',
    clerk: 'Clerk',
  });

export const PROJECT_ASSIGNMENT_STATUS_FILTERS = ['active', 'ended', 'all'] as const;
export type ProjectAssignmentStatusFilter = (typeof PROJECT_ASSIGNMENT_STATUS_FILTERS)[number];

export const OBJECT_ID_HEX_PATTERN = /^[a-fA-F0-9]{24}$/;

export type ProjectRestrictOnlyOverrides = Partial<
  Record<PermissionModuleCode, Partial<Record<PermissionActionCode, false>>>
>;

export type DeniedCellsMap = Partial<
  Record<PermissionModuleCode, Partial<Record<PermissionActionCode, boolean>>>
>;

export interface RestrictOnlyModuleOption {
  module: PermissionModuleCode;
  label: string;
  actions: readonly PermissionActionCode[];
}

const RESTRICT_ACTION_CANDIDATES: readonly PermissionActionCode[] = [
  'EDIT',
  'DELETE',
  'APPROVE',
  'EXPORT',
];

const RESTRICT_MODULE_CANDIDATES: readonly PermissionModuleCode[] = [
  'COURT_TRANSACTIONS',
  'COUNSEL_TRANSACTIONS',
  'DRAFTING',
  'EXPENSES',
  'DOCUMENTS',
  'REPORTS_LEDGERS',
];

/**
 * Focused operational modules and applicable actions eligible for project-level
 * restrict-only denials. Strictly omits all `N/A` actions (`RBAC-006`).
 */
export const RESTRICT_ONLY_MODULE_OPTIONS: readonly RestrictOnlyModuleOption[] = Object.freeze(
  RESTRICT_MODULE_CANDIDATES.map((mod) => ({
    module: mod,
    label: PERMISSION_MODULE_META[mod].label,
    actions: Object.freeze(
      RESTRICT_ACTION_CANDIDATES.filter((action) => isActionApplicable(mod, action)),
    ),
  })),
);

export const createAssignmentFormSchema = z.object({
  projectId: z
    .string()
    .trim()
    .regex(OBJECT_ID_HEX_PATTERN, 'Enter a valid 24-character hex Project ObjectId'),
  userId: z.string().trim().regex(OBJECT_ID_HEX_PATTERN, 'Select a valid firm team member'),
  assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES),
});

export const updateAssignmentFormSchema = z.object({
  assignmentRole: z.enum(PROJECT_ASSIGNMENT_ROLES),
});

export const unassignFormSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(500, 'Reason must be at most 500 characters'),
});

export type CreateAssignmentFormValues = z.infer<typeof createAssignmentFormSchema>;
export type UpdateAssignmentFormValues = z.infer<typeof updateAssignmentFormSchema>;
export type UnassignFormValues = z.infer<typeof unassignFormSchema>;

/**
 * Converts checkbox state into a strictly restrict-only backend payload.
 * Emits ONLY `false` denials (NEVER `true` elevation) and collapses empty maps to `null`.
 */
export function buildRestrictOnlyOverridesPayload(
  deniedCells: DeniedCellsMap,
): ProjectRestrictOnlyOverrides | null {
  const payload: ProjectRestrictOnlyOverrides = {};

  for (const [modKey, rawRow] of Object.entries(deniedCells)) {
    if (!rawRow) continue;
    const mod = modKey as PermissionModuleCode;
    const bucket: Partial<Record<PermissionActionCode, false>> = {};
    for (const [actionKey, isDenied] of Object.entries(rawRow)) {
      const action = actionKey as PermissionActionCode;
      if (isDenied === true && isActionApplicable(mod, action)) {
        bucket[action] = false;
      }
    }
    if (Object.keys(bucket).length > 0) {
      payload[mod] = bucket;
    }
  }

  return Object.keys(payload).length > 0 ? payload : null;
}

/**
 * Hydrates checkbox state strictly from stored `false` denials.
 * Ignores any unexpected `true` entries (never displays elevation grants).
 */
export function overridesToDeniedCells(
  overrides: ProjectRestrictOnlyOverrides | null | undefined,
): DeniedCellsMap {
  const denied: DeniedCellsMap = {};
  if (!overrides) return denied;

  for (const [modKey, rawRow] of Object.entries(overrides)) {
    if (!rawRow) continue;
    const mod = modKey as PermissionModuleCode;
    const bucket: Partial<Record<PermissionActionCode, boolean>> = {};
    for (const [actionKey, value] of Object.entries(rawRow)) {
      const action = actionKey as PermissionActionCode;
      if (value === false) {
        bucket[action] = true;
      }
    }
    if (Object.keys(bucket).length > 0) {
      denied[mod] = bucket;
    }
  }

  return denied;
}

export function countActiveRestrictions(
  overrides: ProjectRestrictOnlyOverrides | null | undefined,
): number {
  if (!overrides) return 0;
  let total = 0;
  for (const rawRow of Object.values(overrides)) {
    if (!rawRow) continue;
    for (const value of Object.values(rawRow)) {
      if (value === false) total += 1;
    }
  }
  return total;
}

export interface RestrictionDescriptor {
  module: PermissionModuleCode;
  moduleLabel: string;
  action: PermissionActionCode;
  actionLabel: string;
}

export function listActiveRestrictions(
  overrides: ProjectRestrictOnlyOverrides | null | undefined,
): RestrictionDescriptor[] {
  if (!overrides) return [];
  const items: RestrictionDescriptor[] = [];

  for (const [modKey, rawRow] of Object.entries(overrides)) {
    if (!rawRow) continue;
    const mod = modKey as PermissionModuleCode;
    const moduleLabel = PERMISSION_MODULE_META[mod]?.label ?? mod;
    for (const [actionKey, value] of Object.entries(rawRow)) {
      if (value !== false) continue;
      const action = actionKey as PermissionActionCode;
      const actionLabel = PERMISSION_ACTION_LABELS[action] ?? action;
      items.push({ module: mod, moduleLabel, action, actionLabel });
    }
  }

  return items;
}
