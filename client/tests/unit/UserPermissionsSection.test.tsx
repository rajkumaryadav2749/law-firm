import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultFieldVisibilityFlags,
  createEmptyPermissionMatrix,
} from '@/config/permissions';
import * as roleTemplatesApi from '@/features/roles/roleTemplatesApi';
import { UserPermissionsSection } from '@/features/users/components/UserPermissionsSection';
import { ApiClientError } from '@/lib/apiClient';

vi.mock('@/features/roles/roleTemplatesApi', () => ({
  listRoleTemplates: vi.fn(),
  getRoleTemplate: vi.fn(),
  createRoleTemplate: vi.fn(),
  updateRoleTemplate: vi.fn(),
  seedDefaultRoleTemplates: vi.fn(),
  activateRoleTemplate: vi.fn(),
  deactivateRoleTemplate: vi.fn(),
  getUserPermissions: vi.fn(),
  updateUserPermissions: vi.fn(),
  getMyPermissions: vi.fn(),
}));

const TPL_A: roleTemplatesApi.RoleTemplateDto = {
  id: '65fc00000000000000000011',
  firmId: '65fc00000000000000000001',
  name: 'Senior Associate',
  description: '',
  targetUserType: 'user',
  permissions: createEmptyPermissionMatrix(),
  fieldVisibilityDefaults: {
    ...createDefaultFieldVisibilityFlags(),
    canViewInternalSynopsis: true,
  },
  isSystemDefault: true,
  isActive: true,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
};

const TPL_B: roleTemplatesApi.RoleTemplateDto = {
  ...TPL_A,
  id: '65fc00000000000000000012',
  name: 'Court Clerk',
  targetUserType: 'staff',
  fieldVisibilityDefaults: createDefaultFieldVisibilityFlags(),
};

const BASE_PERMS: roleTemplatesApi.UserEffectivePermissionsDto = {
  userId: '65fc00000000000000000201',
  firmId: '65fc00000000000000000001',
  userType: 'staff',
  authzVersion: 2,
  roleTemplate: TPL_B,
  permissionOverrides: { EXPENSES: { ADD: false } },
  fieldVisibility: createDefaultFieldVisibilityFlags(),
  effectiveFieldVisibility: createDefaultFieldVisibilityFlags(),
  effectivePermissions: createEmptyPermissionMatrix(),
  resolvedMatrix: {} as never,
};

describe('UserPermissionsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders single template <select>, staff ceiling notice, 80 override selects + 16 N/A cells, 6 field toggles, reset, and save', async () => {
    const user = userEvent.setup();
    const onAuthzVersionChanged = vi.fn();

    vi.mocked(roleTemplatesApi.getUserPermissions).mockResolvedValueOnce(BASE_PERMS);
    vi.mocked(roleTemplatesApi.listRoleTemplates).mockResolvedValueOnce({
      items: [TPL_A, TPL_B],
      meta: { page: 1, limit: 100, total: 2, totalPages: 1 },
      requestId: 'req-tpl',
    });
    vi.mocked(roleTemplatesApi.updateUserPermissions)
      .mockResolvedValueOnce({
        ...BASE_PERMS,
        roleTemplate: TPL_A,
        authzVersion: 3,
        effectiveFieldVisibility: {
          ...createDefaultFieldVisibilityFlags(),
          canViewInternalSynopsis: true,
        },
      })
      .mockResolvedValueOnce({
        ...BASE_PERMS,
        roleTemplate: TPL_A,
        permissionOverrides: {},
        authzVersion: 4,
      })
      .mockResolvedValueOnce({
        ...BASE_PERMS,
        roleTemplate: TPL_A,
        permissionOverrides: {},
        effectiveFieldVisibility: TPL_A.fieldVisibilityDefaults,
        authzVersion: 5,
      });

    render(
      <UserPermissionsSection
        userId={BASE_PERMS.userId}
        userType="staff"
        onAuthzVersionChanged={onAuthzVersionChanged}
      />,
    );

    const select = await screen.findByLabelText('Assigned Role Template');
    expect(select).not.toHaveAttribute('multiple');
    expect(screen.getByTestId('ceiling-notice-staff')).toHaveTextContent('PAYMENT_PAY');

    const table = screen.getByRole('table', { name: /16 by 6 role permission matrix/i });
    expect(within(table).getAllByRole('combobox')).toHaveLength(80);
    expect(table.querySelectorAll('[data-cell-state="na"]')).toHaveLength(16);

    const fvGroup = screen.getByRole('group', { name: /Sensitive field visibility flags/i });
    expect(within(fvGroup).getAllByRole('checkbox')).toHaveLength(6);

    await user.selectOptions(select, TPL_A.id);
    await user.selectOptions(within(table).getByLabelText('Drafting Delete override'), 'allow');
    await user.click(within(fvGroup).getByLabelText(/Internal Synopsis & Notes/i));
    await user.click(screen.getByRole('button', { name: 'Save Permissions' }));

    await waitFor(() => {
      expect(roleTemplatesApi.updateUserPermissions).toHaveBeenCalledWith(BASE_PERMS.userId, {
        roleTemplateId: TPL_A.id,
        permissionOverrides: {
          EXPENSES: { ADD: false },
          DRAFTING: { DELETE: true },
        },
        fieldVisibility: expect.objectContaining({ canViewInternalSynopsis: true }),
      });
    });
    expect(onAuthzVersionChanged).toHaveBeenCalledWith(3);

    // Reset all overrides
    await user.click(screen.getByRole('button', { name: 'Reset All Overrides' }));
    await waitFor(() => {
      expect(roleTemplatesApi.updateUserPermissions).toHaveBeenCalledWith(BASE_PERMS.userId, {
        resetOverrides: true,
      });
    });

    // Reset field visibility to template defaults
    await user.click(screen.getByRole('button', { name: 'Reset to Template Defaults' }));
    await waitFor(() => {
      expect(roleTemplatesApi.updateUserPermissions).toHaveBeenCalledWith(BASE_PERMS.userId, {
        resetFieldVisibilityToTemplate: true,
      });
    });
  });

  it('surfaces 403 panel ceiling save errors with requestId cleanly', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.getUserPermissions).mockResolvedValueOnce({
      ...BASE_PERMS,
      userType: 'user',
    });
    vi.mocked(roleTemplatesApi.listRoleTemplates).mockResolvedValueOnce({
      items: [TPL_A],
      meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
      requestId: 'req-l',
    });
    vi.mocked(roleTemplatesApi.updateUserPermissions).mockRejectedValueOnce(
      new ApiClientError({
        code: 'PANEL_CEILING_DENIED',
        status: 403,
        message: 'Panel ceiling denied',
        requestId: 'req-ceil-403',
      }),
    );

    render(<UserPermissionsSection userId={BASE_PERMS.userId} userType="user" />);
    expect(await screen.findByTestId('ceiling-notice-user')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Permissions' }));
    expect(await screen.findByTestId('user-permissions-save-error')).toHaveTextContent(
      'req-ceil-403',
    );
  });

  it('handles 403 load, 500+retry, clearing an override to inherit, 409 save, and firmAdmin view', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.getUserPermissions).mockRejectedValueOnce(
      new ApiClientError({ code: 'FORBIDDEN', status: 403, message: 'No access' }),
    );
    vi.mocked(roleTemplatesApi.listRoleTemplates).mockResolvedValueOnce({
      items: [],
      meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
      requestId: 'req-0',
    });
    const v403 = render(<UserPermissionsSection userId={BASE_PERMS.userId} userType="firmAdmin" />);
    expect(await screen.findByTestId('user-permissions-permission-denied')).toBeInTheDocument();
    v403.unmount();

    vi.mocked(roleTemplatesApi.getUserPermissions)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: 'Load failed',
          requestId: 'req-up-500',
        }),
      )
      .mockResolvedValueOnce({ ...BASE_PERMS, userType: 'firmAdmin' });
    vi.mocked(roleTemplatesApi.listRoleTemplates)
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
        requestId: 'req-t0',
      })
      .mockResolvedValueOnce({
        items: [TPL_A],
        meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
        requestId: 'req-t1',
      });
    vi.mocked(roleTemplatesApi.updateUserPermissions).mockRejectedValueOnce(
      new ApiClientError({
        code: 'CONFLICT_STALE_VERSION',
        status: 409,
        message: 'Inactive template',
        requestId: 'req-up-409',
      }),
    );

    render(<UserPermissionsSection userId={BASE_PERMS.userId} userType="firmAdmin" />);
    expect(await screen.findByTestId('user-permissions-error')).toHaveTextContent('req-up-500');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    const table = await screen.findByRole('table', { name: /16 by 6 role permission matrix/i });
    expect(screen.queryByTestId('ceiling-notice-staff')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ceiling-notice-user')).not.toBeInTheDocument();

    await user.selectOptions(within(table).getByLabelText('Expenses Add override'), 'inherit');
    await user.click(screen.getByRole('button', { name: 'Save Permissions' }));
    expect(await screen.findByTestId('user-permissions-save-error')).toHaveTextContent(
      'req-up-409',
    );
    expect(roleTemplatesApi.updateUserPermissions).toHaveBeenCalledWith(BASE_PERMS.userId, {
      roleTemplateId: TPL_B.id,
      permissionOverrides: { EXPENSES: { ADD: null } },
      fieldVisibility: createDefaultFieldVisibilityFlags(),
    });
  });
});
