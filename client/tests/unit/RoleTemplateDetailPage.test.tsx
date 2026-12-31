import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDefaultFieldVisibilityFlags,
  createEmptyPermissionMatrix,
} from '@/config/permissions';
import * as roleTemplatesApi from '@/features/roles/roleTemplatesApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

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

const FIRM_ADMIN_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65fc00000000000000000101',
  sessionId: '65fc00000000000000000777',
  firmId: '65fc00000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'firmAdmin',
  roleTemplateId: '000000000000000000000001',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera Verma',
};

const TPL_ID = '65fc00000000000000000010';
const BASE_TPL: roleTemplatesApi.RoleTemplateDto = {
  id: TPL_ID,
  firmId: '65fc00000000000000000001',
  name: 'Senior Associate',
  description: 'Litigation team template',
  targetUserType: 'user',
  permissions: createEmptyPermissionMatrix(),
  fieldVisibilityDefaults: createDefaultFieldVisibilityFlags(),
  isSystemDefault: true,
  isActive: true,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
};

function renderDetail(id = TPL_ID) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'firm-jwt', actor: FIRM_ADMIN_ACTOR });
  return render(
    <MemoryRouter initialEntries={[`/firm/roles/${id}`]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('RoleTemplateDetailPage (/firm/roles/:templateId)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('edits matrix + 6 sensitive field visibility toggles, handles 409 deactivate error, deactivates and reactivates', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.getRoleTemplate).mockResolvedValueOnce(BASE_TPL);
    vi.mocked(roleTemplatesApi.updateRoleTemplate).mockResolvedValueOnce({
      template: {
        ...BASE_TPL,
        fieldVisibilityDefaults: {
          ...BASE_TPL.fieldVisibilityDefaults,
          canViewInternalSynopsis: true,
        },
      },
      affectedUsersCount: 2,
      requestId: 'req-upd',
    });
    vi.mocked(roleTemplatesApi.deactivateRoleTemplate)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Template still assigned to 2 active users',
          requestId: 'req-in-use',
        }),
      )
      .mockResolvedValueOnce({
        template: { ...BASE_TPL, isActive: false },
        requestId: 'req-deact',
      });
    vi.mocked(roleTemplatesApi.activateRoleTemplate).mockResolvedValueOnce({
      template: { ...BASE_TPL, isActive: true },
      requestId: 'req-act',
    });

    renderDetail();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Senior Associate' }),
    ).toBeInTheDocument();

    const matrixTable = screen.getByRole('table', { name: /16 by 6 role permission matrix/i });
    expect(within(matrixTable).getAllByRole('checkbox')).toHaveLength(80);
    expect(matrixTable.querySelectorAll('[data-cell-state="na"]')).toHaveLength(16);

    const fvGroup = screen.getByRole('group', { name: /Sensitive field visibility flags/i });
    expect(within(fvGroup).getAllByRole('checkbox')).toHaveLength(6);

    await user.click(within(matrixTable).getByLabelText('Client Master View'));
    await user.click(within(fvGroup).getByLabelText(/Internal Synopsis & Notes/i));
    await user.click(screen.getByRole('button', { name: 'Save Template Changes' }));

    await waitFor(() => {
      expect(roleTemplatesApi.updateRoleTemplate).toHaveBeenCalledWith(
        TPL_ID,
        expect.objectContaining({
          fieldVisibilityDefaults: expect.objectContaining({ canViewInternalSynopsis: true }),
        }),
      );
    });
    expect(await screen.findByTestId('role-detail-notice')).toHaveTextContent(
      '2 assigned user session(s) refreshed via authzVersion',
    );

    // Deactivate blocked (409) then succeeds
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/i), 'Retiring template');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Deactivation' }));
    expect(await within(dialog).findByTestId('role-lifecycle-error')).toHaveTextContent(
      'req-in-use',
    );

    await user.click(within(dialog).getByRole('button', { name: 'Confirm Deactivation' }));
    expect(await screen.findByTestId('role-detail-status-inactive')).toBeInTheDocument();

    // Reactivate
    await user.click(screen.getByRole('button', { name: 'Activate' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm Activation' }),
    );
    expect(await screen.findByTestId('role-detail-status-active')).toBeInTheDocument();
  }, 15_000);

  it('renders clean 404, 403, 500+retry, save 409 Reload Latest, and dialog validation/Escape', async () => {
    const user = userEvent.setup();
    vi.mocked(roleTemplatesApi.getRoleTemplate).mockRejectedValueOnce(
      new ApiClientError({ code: 'NOT_FOUND', status: 404, message: 'Resource not found' }),
    );
    const v404 = renderDetail();
    expect(await screen.findByTestId('role-detail-not-found')).toBeInTheDocument();
    v404.unmount();

    vi.mocked(roleTemplatesApi.getRoleTemplate).mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Forbidden',
        requestId: 'req-det-403',
      }),
    );
    const v403 = renderDetail();
    expect(await screen.findByTestId('role-detail-permission-denied')).toHaveTextContent(
      'req-det-403',
    );
    v403.unmount();

    vi.mocked(roleTemplatesApi.getRoleTemplate)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_SERVER_ERROR',
          status: 500,
          message: 'Oops',
          requestId: 'req-det-500',
        }),
      )
      .mockResolvedValueOnce(BASE_TPL)
      .mockResolvedValueOnce(BASE_TPL);
    vi.mocked(roleTemplatesApi.updateRoleTemplate).mockRejectedValueOnce(
      new ApiClientError({
        code: 'CONFLICT_STALE_VERSION',
        status: 409,
        message: 'Duplicate name',
        requestId: 'req-save-409',
      }),
    );

    renderDetail();
    expect(await screen.findByTestId('role-detail-error')).toHaveTextContent('req-det-500');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Senior Associate' })).toBeInTheDocument();

    // Save 409 -> Reload Latest
    await user.click(screen.getByRole('button', { name: 'Save Template Changes' }));
    expect(await screen.findByTestId('role-detail-save-error')).toHaveTextContent('req-save-409');
    await user.click(screen.getByRole('button', { name: 'Reload Latest' }));
    await waitFor(() => {
      expect(screen.queryByTestId('role-detail-save-error')).not.toBeInTheDocument();
    });

    // Deactivate reason validation + Escape close
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dlg = screen.getByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Confirm Deactivation' }));
    expect(
      await within(dlg).findByText(/Reason must be at least 3 characters/i),
    ).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
