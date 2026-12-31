import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import {
  assertActionApplicable,
  createEmptyPermissionMatrix,
  getApplicableActionsForModule,
  getNonApplicableCells,
  isActionApplicable,
  isPermissionActionCode,
  isPermissionModuleCode,
  PERMISSION_ACTIONS,
  PERMISSION_APPLICABILITY_MATRIX,
  PERMISSION_MODULE_META,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionModuleCode,
  sanitizePermissionMatrixForStorage,
  STARTER_ROLE_TEMPLATE_PRESETS,
  validatePermissionMatrix,
  validatePermissionOverrides,
} from '@/constants/permissions.js';
import { AppError } from '@/utils/appError.js';
import {
  permissionMatrixSchema,
  permissionOverridesSchema,
} from '@/validations/permissionMatrix.validation.js';

const EXPECTED_NA_CELLS: ReadonlyArray<readonly [PermissionModuleCode, PermissionActionCode]> = [
  ['FIRM_MASTER', 'ADD'],
  ['FIRM_MASTER', 'DELETE'],
  ['FIRM_MASTER', 'APPROVE'],
  ['SHARED_DIRECTORY', 'EDIT'],
  ['SHARED_DIRECTORY', 'DELETE'],
  ['SHARED_DIRECTORY', 'APPROVE'],
  ['CLIENT_MASTER', 'APPROVE'],
  ['PROJECT_MASTER', 'APPROVE'],
  ['COUNSEL_TRANSACTIONS', 'APPROVE'],
  ['DRAFTING', 'APPROVE'],
  ['REPORTS_LEDGERS', 'ADD'],
  ['REPORTS_LEDGERS', 'EDIT'],
  ['REPORTS_LEDGERS', 'DELETE'],
  ['REPORTS_LEDGERS', 'APPROVE'],
  ['USER_STAFF_MANAGEMENT', 'APPROVE'],
  ['DOCUMENTS', 'APPROVE'],
];

describe('canonical 16×6 permission contract & truth table (017.1)', () => {
  it('enforces exact 16 modules, 6 actions, 80 toggle cells, and 16 N/A cells', () => {
    expect(PERMISSION_MODULES).toHaveLength(16);
    expect(PERMISSION_ACTIONS).toHaveLength(6);
    expect(Object.keys(PERMISSION_MODULE_META)).toHaveLength(16);

    let toggleCount = 0;
    let naCount = 0;
    for (const mod of PERMISSION_MODULES) {
      expect(isPermissionModuleCode(mod)).toBe(true);
      const applicable = getApplicableActionsForModule(mod);
      expect(applicable.length).toBeGreaterThanOrEqual(2);
      for (const action of PERMISSION_ACTIONS) {
        expect(isPermissionActionCode(action)).toBe(true);
        const state = PERMISSION_APPLICABILITY_MATRIX[mod][action];
        if (state === 'toggle') {
          toggleCount += 1;
          expect(isActionApplicable(mod, action)).toBe(true);
          expect(() => assertActionApplicable(mod, action)).not.toThrow();
        } else {
          naCount += 1;
          expect(isActionApplicable(mod, action)).toBe(false);
          expect(() => assertActionApplicable(mod, action)).toThrow(AppError);
          try {
            assertActionApplicable(mod, action);
          } catch (err) {
            expect(err).toBeInstanceOf(AppError);
            expect((err as AppError).statusCode).toBe(403);
            expect((err as AppError).code).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
          }
        }
      }
    }

    expect(toggleCount + naCount).toBe(96);
    expect(toggleCount).toBe(80);
    expect(naCount).toBe(16);
    expect(getNonApplicableCells()).toEqual(EXPECTED_NA_CELLS);
    expect(isPermissionModuleCode('UNKNOWN_MODULE')).toBe(false);
    expect(isPermissionActionCode('IMPERSONATE')).toBe(false);
  });

  it('returns fresh deep-cloned all-false matrices from createEmptyPermissionMatrix', () => {
    const first = createEmptyPermissionMatrix();
    const second = createEmptyPermissionMatrix();
    first.PROJECT_MASTER.VIEW = true;
    expect(second.PROJECT_MASTER.VIEW).toBe(false);
  });

  it('rejects unknown keys, invalid types, and true on any of the 16 N/A cells (guards + Zod)', () => {
    const valid = createEmptyPermissionMatrix();
    expect(validatePermissionMatrix(valid)).toEqual(valid);
    expect(permissionMatrixSchema.safeParse(valid).success).toBe(true);

    // Every single N/A cell set to true must fail with 403 ACTION_NOT_APPLICABLE and Zod error
    for (const [mod, action] of EXPECTED_NA_CELLS) {
      const tamperedMatrix = createEmptyPermissionMatrix();
      tamperedMatrix[mod][action] = true;

      for (const fn of [validatePermissionMatrix, sanitizePermissionMatrixForStorage]) {
        try {
          fn(tamperedMatrix);
          expect.unreachable(`Expected ACTION_NOT_APPLICABLE for ${mod}.${action}`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).statusCode).toBe(403);
          expect((err as AppError).code).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
        }
      }

      try {
        validatePermissionOverrides({ [mod]: { [action]: true } });
        expect.unreachable(`Expected ACTION_NOT_APPLICABLE override for ${mod}.${action}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(403);
        expect((err as AppError).code).toBe(ERROR_CODES.ACTION_NOT_APPLICABLE);
      }

      expect(permissionMatrixSchema.safeParse(tamperedMatrix).success).toBe(false);
      expect(permissionOverridesSchema.safeParse({ [mod]: { [action]: true } }).success).toBe(
        false,
      );

      // false or null on N/A override stays safe
      expect(validatePermissionOverrides({ [mod]: { [action]: false } })).toEqual({
        [mod]: { [action]: false },
      });
      expect(permissionOverridesSchema.safeParse({ [mod]: { [action]: null } }).success).toBe(true);
    }

    // Invalid shapes & unknown keys -> 400 VALIDATION_ERROR
    for (const invalidInput of [
      null,
      [],
      { ...valid, EXTRA_MOD: valid.DOCUMENTS },
      { ...valid, FIRM_MASTER: { ...valid.FIRM_MASTER, EXTRA_ACT: false } },
      { ...valid, FIRM_MASTER: { ...valid.FIRM_MASTER, VIEW: 'yes' } },
      { FIRM_MASTER: valid.FIRM_MASTER },
    ]) {
      try {
        validatePermissionMatrix(invalidInput);
        expect.unreachable('Expected VALIDATION_ERROR');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(400);
        expect((err as AppError).code).toBe(ERROR_CODES.VALIDATION_ERROR);
      }
    }

    expect(
      sanitizePermissionMatrixForStorage({
        CLIENT_MASTER: { VIEW: true, ADD: true, EDIT: undefined },
      }).CLIENT_MASTER,
    ).toEqual({
      VIEW: true,
      ADD: true,
      EDIT: false,
      DELETE: false,
      APPROVE: false,
      EXPORT: false,
    });

    expect(() => validatePermissionOverrides({ UNKNOWN: { VIEW: true } })).toThrow(AppError);
    expect(() => validatePermissionOverrides({ CLIENT_MASTER: { NOPE: true } })).toThrow(AppError);
    expect(() => validatePermissionOverrides({ CLIENT_MASTER: 'bad' })).toThrow(AppError);
    expect(() => validatePermissionOverrides({ CLIENT_MASTER: { VIEW: 'bad' } })).toThrow(AppError);
    expect(validatePermissionOverrides({ CLIENT_MASTER: { VIEW: undefined } })).toEqual({});
  });

  it('validates all 5 D-05 starter role templates and hard blocks staff PAYMENT_PAY & USER_STAFF_MANAGEMENT', () => {
    expect(STARTER_ROLE_TEMPLATE_PRESETS).toHaveLength(5);
    const names = STARTER_ROLE_TEMPLATE_PRESETS.map((p) => p.name);
    expect(names).toEqual([
      'Firm Admin',
      'Senior Associate',
      'Junior Associate',
      'Accountant',
      'Court Clerk',
    ]);

    for (const preset of STARTER_ROLE_TEMPLATE_PRESETS) {
      expect(preset.isSystemDefault).toBe(true);
      expect(preset.policyHoldTag).toBe('D-05');
      expect(() => validatePermissionMatrix(preset.permissions)).not.toThrow();
      expect(permissionMatrixSchema.safeParse(preset.permissions).success).toBe(true);

      for (const [mod, action] of EXPECTED_NA_CELLS) {
        expect(preset.permissions[mod][action]).toBe(false);
      }

      if (preset.targetUserType !== 'firmAdmin') {
        expect(Object.values(preset.permissions.USER_STAFF_MANAGEMENT).every((v) => !v)).toBe(true);
      }
    }

    const firmAdmin = STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === 'firmAdmin')!;
    expect(firmAdmin.projectScopePolicy).toBe('allFirmProjects');
    expect(Object.values(firmAdmin.fieldVisibilityDefaults).every(Boolean)).toBe(true);

    const courtClerk = STARTER_ROLE_TEMPLATE_PRESETS.find((p) => p.key === 'courtClerk')!;
    expect(courtClerk.targetUserType).toBe('staff');
    expect(Object.values(courtClerk.permissions.PAYMENT_PAY).every((v) => !v)).toBe(true);
    expect(Object.values(courtClerk.permissions.USER_STAFF_MANAGEMENT).every((v) => !v)).toBe(true);
    expect(Object.values(courtClerk.fieldVisibilityDefaults).every((v) => !v)).toBe(true);
  });

  it('maintains exact text-level parity with decoupled client/src/config/permissions.ts', () => {
    const clientPermissionsPath = path.resolve(
      process.cwd(),
      '../client/src/config/permissions.ts',
    );
    const source = fs.readFileSync(clientPermissionsPath, 'utf8');

    for (const mod of PERMISSION_MODULES) {
      expect(source).toContain(`'${mod}'`);
      for (const action of PERMISSION_ACTIONS) {
        const expected = PERMISSION_APPLICABILITY_MATRIX[mod][action];
        const blockRegex = new RegExp(`${mod}:\\s*Object\\.freeze\\(\\{([\\s\\S]*?)\\}\\)`);
        const match = blockRegex.exec(source);
        expect(match?.[1]).toBeTruthy();
        expect(match![1]).toContain(`${action}: '${expected}'`);
      }
    }
    for (const action of PERMISSION_ACTIONS) {
      expect(source).toContain(`'${action}'`);
    }
  });
});
