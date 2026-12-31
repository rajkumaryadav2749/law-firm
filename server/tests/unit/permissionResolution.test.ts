import { describe, expect, it } from 'vitest';

import { ERROR_CODES } from '@/constants/errorCodes.js';
import { createEmptyPermissionMatrix, getNonApplicableCells } from '@/constants/permissions.js';
import { AppError } from '@/utils/appError.js';
import {
  isBlockedByPanelCeiling,
  mergePermissionOverrides,
  resolveEffectivePermissionCell,
  resolveEffectivePermissionMatrix,
} from '@/utils/permissionResolution.js';

describe('permissionResolution pure engine (017.2)', () => {
  it('enforces exact precedence: N/A > panelCeiling > userDeny > userAllow > template', () => {
    const template = createEmptyPermissionMatrix();
    template.EXPENSES.VIEW = true;
    template.EXPENSES.ADD = true;
    template.PAYMENT_PAY.ADD = true;
    template.USER_STAFF_MANAGEMENT.VIEW = true;

    // 1. N/A always denied even when raw matrix and override force true (RBAC-006)
    const rawTampered = createEmptyPermissionMatrix();
    rawTampered.REPORTS_LEDGERS.ADD = true;
    expect(
      resolveEffectivePermissionCell({
        userType: 'firmAdmin',
        templateMatrix: rawTampered,
        overrides: { REPORTS_LEDGERS: { ADD: true } },
        module: 'REPORTS_LEDGERS',
        action: 'ADD',
      }),
    ).toEqual({ allowed: false, source: 'notApplicable' });

    // 2. Hard panel ceilings (RBAC-005)
    expect(isBlockedByPanelCeiling('staff', 'PAYMENT_PAY')).toBe(true);
    expect(isBlockedByPanelCeiling('user', 'PAYMENT_PAY')).toBe(false);
    expect(isBlockedByPanelCeiling('user', 'USER_STAFF_MANAGEMENT')).toBe(true);
    expect(isBlockedByPanelCeiling('staff', 'USER_STAFF_MANAGEMENT')).toBe(true);
    expect(isBlockedByPanelCeiling('firmAdmin', 'USER_STAFF_MANAGEMENT')).toBe(false);

    expect(
      resolveEffectivePermissionCell({
        userType: 'staff',
        templateMatrix: template,
        overrides: { PAYMENT_PAY: { ADD: true } },
        module: 'PAYMENT_PAY',
        action: 'ADD',
      }),
    ).toEqual({ allowed: false, source: 'panelCeiling' });

    expect(
      resolveEffectivePermissionCell({
        userType: 'user',
        templateMatrix: template,
        overrides: { USER_STAFF_MANAGEMENT: { VIEW: true } },
        module: 'USER_STAFF_MANAGEMENT',
        action: 'VIEW',
      }),
    ).toEqual({ allowed: false, source: 'panelCeiling' });

    // 3. Explicit deny overrides template allow (RBAC-002)
    expect(
      resolveEffectivePermissionCell({
        userType: 'user',
        templateMatrix: template,
        overrides: { EXPENSES: { ADD: false } },
        module: 'EXPENSES',
        action: 'ADD',
      }),
    ).toEqual({ allowed: false, source: 'userDenyOverride' });

    // 4. Explicit allow overrides template deny on applicable non-ceiling cell
    expect(
      resolveEffectivePermissionCell({
        userType: 'user',
        templateMatrix: template,
        overrides: { EXPENSES: { DELETE: true } },
        module: 'EXPENSES',
        action: 'DELETE',
      }),
    ).toEqual({ allowed: true, source: 'userAllowOverride' });

    // 5. null or absent override inherits template
    expect(
      resolveEffectivePermissionCell({
        userType: 'user',
        templateMatrix: template,
        overrides: { EXPENSES: { VIEW: null } },
        module: 'EXPENSES',
        action: 'VIEW',
      }),
    ).toEqual({ allowed: true, source: 'template' });

    // Full matrix resolution
    const full = resolveEffectivePermissionMatrix({
      userType: 'staff',
      templateMatrix: template,
      overrides: { EXPENSES: { ADD: false, EXPORT: true } },
    });
    expect(full.effectivePermissions.EXPENSES.ADD).toBe(false);
    expect(full.resolvedMatrix.EXPENSES.ADD.source).toBe('userDenyOverride');
    expect(full.effectivePermissions.EXPENSES.EXPORT).toBe(true);
    expect(full.resolvedMatrix.EXPENSES.EXPORT.source).toBe('userAllowOverride');
    expect(full.effectivePermissions.PAYMENT_PAY.ADD).toBe(false);
    expect(full.resolvedMatrix.PAYMENT_PAY.ADD.source).toBe('panelCeiling');

    for (const [mod, action] of getNonApplicableCells()) {
      expect(full.resolvedMatrix[mod][action]).toEqual({
        allowed: false,
        source: 'notApplicable',
      });
    }
  });

  it('merges sparse overrides, clears null entries, prunes empty buckets, and rejects N/A: true', () => {
    const step1 = mergePermissionOverrides(undefined, {
      EXPENSES: { ADD: false, EXPORT: true },
    });
    expect(step1).toEqual({ EXPENSES: { ADD: false, EXPORT: true } });

    const step2 = mergePermissionOverrides(step1, {
      EXPENSES: { ADD: null, EXPORT: null },
      DRAFTING: { EDIT: true },
    });
    expect(step2).toEqual({ DRAFTING: { EDIT: true } });

    expect(() =>
      mergePermissionOverrides(step2, {
        REPORTS_LEDGERS: { ADD: true },
      }),
    ).toThrowError(
      expect.objectContaining({
        statusCode: 403,
        code: ERROR_CODES.ACTION_NOT_APPLICABLE,
      }) as AppError,
    );

    expect(() => mergePermissionOverrides(step2, { NO_SUCH_MOD: { VIEW: true } })).toThrow(
      AppError,
    );
  });
});
