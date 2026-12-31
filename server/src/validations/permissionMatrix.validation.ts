import { z } from 'zod';

import {
  isActionApplicable,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/constants/permissions.js';

export const permissionModuleSchema = z.enum(PERMISSION_MODULES);
export const permissionActionSchema = z.enum(PERMISSION_ACTIONS);

function buildModuleRowSchema(moduleCode: PermissionModuleCode) {
  const shape = {} as Record<PermissionActionCode, z.ZodType<boolean>>;
  for (const action of PERMISSION_ACTIONS) {
    shape[action] = z.boolean().refine((val) => !val || isActionApplicable(moduleCode, action), {
      message: `Action "${action}" is not applicable for module "${moduleCode}"`,
    });
  }
  return z.object(shape).strict();
}

function buildModuleOverrideRowSchema(moduleCode: PermissionModuleCode) {
  const shape = {} as Record<PermissionActionCode, z.ZodOptional<z.ZodType<boolean | null>>>;
  for (const action of PERMISSION_ACTIONS) {
    shape[action] = z
      .boolean()
      .nullable()
      .refine((val) => val !== true || isActionApplicable(moduleCode, action), {
        message: `Action "${action}" is not applicable for module "${moduleCode}"`,
      })
      .optional();
  }
  return z.object(shape).strict();
}

const fullMatrixShape = {} as Record<PermissionModuleCode, ReturnType<typeof buildModuleRowSchema>>;
const overridesShape = {} as Record<
  PermissionModuleCode,
  z.ZodOptional<ReturnType<typeof buildModuleOverrideRowSchema>>
>;

for (const mod of PERMISSION_MODULES) {
  fullMatrixShape[mod] = buildModuleRowSchema(mod);
  overridesShape[mod] = buildModuleOverrideRowSchema(mod).optional();
}

/**
 * Strict Zod schema for a complete 16×6 `role_templates.permissions` matrix.
 * Rejects unknown/missing module or action keys, non-booleans, and `true` on any `'na'` cell.
 */
export const permissionMatrixSchema = z.object(fullMatrixShape).strict();

/**
 * Strict Zod schema for partial per-user `users.permissionOverrides`.
 * Accepts `boolean | null` per cell (`null` inherits template) and rejects `true` on `'na'` cells.
 */
export const permissionOverridesSchema = z.object(overridesShape).strict();

export type PermissionMatrixDto = z.infer<typeof permissionMatrixSchema>;
export type PermissionOverridesDto = z.infer<typeof permissionOverridesSchema>;
