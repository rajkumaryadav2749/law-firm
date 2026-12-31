import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PermissionMatrixGrid } from '@/components/permissions/PermissionMatrixGrid';
import {
  createEmptyPermissionMatrix,
  getApplicableActionsForModule,
  isActionApplicable,
  PERMISSION_ACTIONS,
  PERMISSION_APPLICABILITY_MATRIX,
  PERMISSION_MODULES,
  type PermissionActionCode,
  type PermissionModuleCode,
} from '@/config/permissions';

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

describe('frontend permissions config & PermissionMatrixGrid (017.1)', () => {
  it('matches exact 16 modules, 6 actions, 80 toggle cells, and 16 N/A cells', () => {
    expect(PERMISSION_MODULES).toHaveLength(16);
    expect(PERMISSION_ACTIONS).toHaveLength(6);

    let toggleCount = 0;
    let naCount = 0;
    for (const mod of PERMISSION_MODULES) {
      const applicable = getApplicableActionsForModule(mod);
      toggleCount += applicable.length;
      for (const action of PERMISSION_ACTIONS) {
        if (PERMISSION_APPLICABILITY_MATRIX[mod][action] === 'na') {
          naCount += 1;
          expect(isActionApplicable(mod, action)).toBe(false);
        } else {
          expect(isActionApplicable(mod, action)).toBe(true);
        }
      }
    }
    expect(toggleCount).toBe(80);
    expect(naCount).toBe(16);
  });

  it('renders 80 interactive checkboxes and 16 non-interactive N/A cells in template mode', async () => {
    const user = userEvent.setup();
    const matrix = createEmptyPermissionMatrix();
    matrix.COURT_TRANSACTIONS.VIEW = true;
    const onChange = vi.fn();

    const { container, rerender } = render(
      <PermissionMatrixGrid mode="template" value={matrix} onChange={onChange} />,
    );

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(80);

    const naCells = container.querySelectorAll('[data-cell-state="na"]');
    expect(naCells).toHaveLength(16);
    for (const cell of naCells) {
      expect(cell).toHaveTextContent('—');
      expect(cell.querySelector('input, button, select')).toBeNull();
    }

    for (const [mod, action] of EXPECTED_NA_CELLS) {
      const exactCell = container.querySelector(
        `[data-cell-state="na"][data-module="${mod}"][data-action="${action}"]`,
      );
      expect(exactCell).not.toBeNull();
      expect(exactCell?.querySelector('input, button, select')).toBeNull();
    }

    await user.click(screen.getByRole('checkbox', { name: 'Project Master View' }));
    expect(onChange).toHaveBeenCalledWith('PROJECT_MASTER', 'VIEW', true);

    await user.click(screen.getByRole('checkbox', { name: 'Court Transactions View' }));
    expect(onChange).toHaveBeenCalledWith('COURT_TRANSACTIONS', 'VIEW', false);

    rerender(<PermissionMatrixGrid mode="template" value={matrix} readOnly onChange={onChange} />);
    for (const cb of screen.getAllByRole('checkbox')) {
      expect(cb).toBeDisabled();
    }
  });

  it('renders inherit/allow/deny selects strictly on the 80 applicable cells in override mode', async () => {
    const user = userEvent.setup();
    const templateMatrix = createEmptyPermissionMatrix();
    templateMatrix.EXPENSES.ADD = true;
    const onChange = vi.fn();

    const { container } = render(
      <PermissionMatrixGrid
        mode="override"
        value={{ EXPENSES: { ADD: false } }}
        templateValue={templateMatrix}
        onChange={onChange}
      />,
    );

    const selects = screen.getAllByRole('combobox');
    expect(selects).toHaveLength(80);

    const naCells = container.querySelectorAll('[data-cell-state="na"]');
    expect(naCells).toHaveLength(16);
    for (const cell of naCells) {
      expect(cell.querySelector('input, button, select')).toBeNull();
    }

    const expensesRow = container.querySelector('tr[data-module="EXPENSES"]') as HTMLElement;
    const addSelect = within(expensesRow).getByRole('combobox', {
      name: 'Expenses Add override',
    });
    expect(addSelect).toHaveValue('deny');
    await user.selectOptions(addSelect, 'allow');
    expect(onChange).toHaveBeenCalledWith('EXPENSES', 'ADD', true);

    await user.selectOptions(addSelect, 'inherit');
    expect(onChange).toHaveBeenCalledWith('EXPENSES', 'ADD', null);
  });
});
