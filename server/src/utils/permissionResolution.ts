import type { UserType } from '@/constants/enums.js';
import {
  createEmptyPermissionMatrix,
  isActionApplicable,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionMatrix,
  type PermissionModuleCode,
  type PermissionOverrides,
  validatePermissionOverrides,
} from '@/constants/permissions.js';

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
 * Pure deterministic panel hard-ceiling check (`docs/04` Sec. C Step 2, `RBAC-005`):
 * - Non-`firmAdmin` (`user` | `staff`) blocked on `USER_STAFF_MANAGEMENT`
 * - `staff` blocked on `PAYMENT_PAY` even if an override grants `true`
 */
export function isBlockedByPanelCeiling(userType: UserType, module: PermissionModuleCode): boolean {
  if (module === 'USER_STAFF_MANAGEMENT' && userType !== 'firmAdmin') {
    return true;
  }
  if (module === 'PAYMENT_PAY' && userType === 'staff') {
    return true;
  }
  return false;
}

/**
 * Resolves a single `(module, action)` cell following strict precedence:
 * 1. `N/A` guard (`RBAC-006`)
 * 2. Hard panel ceilings (`RBAC-005`)
 * 3. User-level explicit deny (`false`) / allow (`true`) overrides (`RBAC-002`)
 * 4. Single role template baseline (`RBAC-001`)
 */
export function resolveEffectivePermissionCell(input: {
  userType: UserType;
  templateMatrix: PermissionMatrix;
  overrides?: PermissionOverrides | null;
  module: PermissionModuleCode;
  action: PermissionActionCode;
}): ResolvedPermissionCell {
  const { userType, templateMatrix, overrides, module, action } = input;

  if (!isActionApplicable(module, action)) {
    return { allowed: false, source: 'notApplicable' };
  }

  if (isBlockedByPanelCeiling(userType, module)) {
    return { allowed: false, source: 'panelCeiling' };
  }

  const overrideVal = overrides?.[module]?.[action];
  if (overrideVal === false) {
    return { allowed: false, source: 'userDenyOverride' };
  }
  if (overrideVal === true) {
    return { allowed: true, source: 'userAllowOverride' };
  }

  return {
    allowed: Boolean(templateMatrix[module]?.[action]),
    source: 'template',
  };
}

/**
 * Resolves all 96 cells of the 16×6 matrix with per-cell provenance and a plain
 * boolean `effectivePermissions` matrix for direct consumption.
 */
export function resolveEffectivePermissionMatrix(input: {
  userType: UserType;
  templateMatrix: PermissionMatrix;
  overrides?: PermissionOverrides | null;
}): {
  effectivePermissions: PermissionMatrix;
  resolvedMatrix: ResolvedPermissionMatrix;
} {
  const effectivePermissions = createEmptyPermissionMatrix();
  const resolvedMatrix = {} as ResolvedPermissionMatrix;

  for (const mod of PERMISSION_MODULES) {
    const resolvedRow = {} as Record<PermissionActionCode, ResolvedPermissionCell>;
    for (const action of PERMISSION_ACTIONS) {
      const cell = resolveEffectivePermissionCell({
        userType: input.userType,
        templateMatrix: input.templateMatrix,
        overrides: input.overrides,
        module: mod,
        action,
      });
      resolvedRow[action] = cell;
      effectivePermissions[mod][action] = cell.allowed;
    }
    resolvedMatrix[mod] = resolvedRow;
  }

  return { effectivePermissions, resolvedMatrix };
}

/**
 * Merges a sparse override patch onto existing stored overrides:
 * - Validates unknown keys (`400 VALIDATION_ERROR`) and `N/A: true` (`403 ACTION_NOT_APPLICABLE`)
 * - `true` / `false` set explicit overrides; `null` clears back to template inheritance
 * - Prunes empty module buckets cleanly; stores only boolean entries
 */
export function mergePermissionOverrides(
  existing: PermissionOverrides | null | undefined,
  patch: unknown,
): Record<string, Record<string, boolean>> {
  const validatedPatch = validatePermissionOverrides(patch);
  const merged: Record<string, Record<string, boolean>> = {};

  if (existing) {
    for (const [mod, row] of Object.entries(existing)) {
      if (!row) continue;
      for (const [action, val] of Object.entries(row)) {
        if (typeof val === 'boolean') {
          (merged[mod] ??= {})[action] = val;
        }
      }
    }
  }

  for (const [mod, row] of Object.entries(validatedPatch)) {
    if (!row) continue;
    const bucket = merged[mod] ? { ...merged[mod] } : {};
    for (const [action, val] of Object.entries(row)) {
      if (val === null) {
        delete bucket[action];
      } else if (typeof val === 'boolean') {
        bucket[action] = val;
      }
    }
    if (Object.keys(bucket).length > 0) {
      merged[mod] = bucket;
    } else {
      delete merged[mod];
    }
  }

  return merged;
}
