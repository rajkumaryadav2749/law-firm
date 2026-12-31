import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as projectAssignmentsApi from '@/features/project-assignments/projectAssignmentsApi';
import * as usersApi from '@/features/users/usersApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

vi.mock('@/features/project-assignments/projectAssignmentsApi', () => ({
  listProjectAssignments: vi.fn().mockResolvedValue({
    items: [],
    meta: { page: 1, limit: 50, total: 0, totalPages: 0 },
    requestId: 'req-mock-pa',
  }),
  listMyProjectAssignments: vi.fn(),
  getProjectAssignment: vi.fn(),
  createProjectAssignment: vi.fn(),
  updateProjectAssignment: vi.fn(),
  unassignProjectAssignment: vi.fn(),
}));

vi.mock('@/features/roles/roleTemplatesApi', () => ({
  listRoleTemplates: vi.fn().mockResolvedValue({
    items: [],
    meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
    requestId: 'req-mock-tpl',
  }),
  getUserPermissions: vi.fn().mockRejectedValue(new Error('not needed in detail smoke')),
  updateUserPermissions: vi.fn(),
}));

vi.mock('@/features/users/usersApi', () => ({
  listFirmUsers: vi.fn(),
  getFirmUser: vi.fn(),
  createFirmUser: vi.fn(),
  updateFirmUser: vi.fn(),
  activateFirmUser: vi.fn(),
  deactivateFirmUser: vi.fn(),
  lockFirmUser: vi.fn(),
  unlockFirmUser: vi.fn(),
  resetFirmUserPassword: vi.fn(),
  getSelfUserProfile: vi.fn(),
  updateSelfUserProfile: vi.fn(),
}));

const ADMIN_ID = '65f600000000000000000101';
const OTHER_ID = '65f600000000000000000102';

const FIRM_ADMIN_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: ADMIN_ID,
  sessionId: '65f600000000000000000777',
  firmId: '65f600000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'firmAdmin',
  roleTemplateId: '000000000000000000000001',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera Verma',
};

const BASE_USER: usersApi.FirmUserDto = {
  id: OTHER_ID,
  firmId: '65f600000000000000000001',
  userType: 'user',
  fullName: 'Rohan Mehta',
  email: 'rohan@firma.in',
  mobile: '+919811122222',
  roleTemplateId: '000000000000000000000002',
  status: 'active',
  assignedProjectIdsCache: ['65f600000000000000000501'],
  mustResetPassword: false,
  lastLoginAt: '2026-12-30T10:00:00.000Z',
  authzVersion: 2,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
};

function renderDetail(userId = OTHER_ID) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'firm-jwt', actor: FIRM_ADMIN_ACTOR });
  return render(
    <MemoryRouter initialEntries={[`/firm/users/${userId}`]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('FirmUserDetailPage (/firm/users/:userId)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('shows self-protection disabled controls and Full Firm Workspace Access for own Firm Admin account', async () => {
    vi.mocked(usersApi.getFirmUser).mockResolvedValueOnce({
      ...BASE_USER,
      id: ADMIN_ID,
      userType: 'firmAdmin',
      fullName: 'Meera Verma',
      assignedProjectIdsCache: [],
    });

    renderDetail(ADMIN_ID);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Meera Verma' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lock' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Deactivate' })).toBeDisabled();
    expect(screen.getByLabelText('Role')).toBeDisabled();
    expect(screen.getByTestId('project-access-admin')).toHaveTextContent(
      'Full Firm Workspace Access — All firm projects',
    );
    expect(screen.queryByText(/ip address|user agent|device id/i)).not.toBeInTheDocument();
  });

  it('runs active -> lock -> unlock -> deactivate -> activate and reset-password lifecycle dialogs with reason validation', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.getFirmUser).mockResolvedValue(BASE_USER);
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [
        {
          id: '65f600000000000000000901',
          firmId: '65f600000000000000000001',
          projectId: '65f600000000000000000501',
          userId: OTHER_ID,
          assignmentRole: 'associate',
          permissionsOverride: null,
          status: 'active',
          assignedAt: '2026-12-01T06:00:00.000Z',
          unassignedAt: null,
          assignedBy: ADMIN_ID,
          unassignedBy: null,
          unassignReason: null,
          createdAt: '2026-12-01T06:00:00.000Z',
          updatedAt: '2026-12-01T06:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 50, total: 1, totalPages: 1 },
      requestId: 'req-pa-1',
    });
    vi.mocked(usersApi.lockFirmUser)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Cannot lock last admin',
          requestId: 'req-lock-409',
        }),
      )
      .mockResolvedValueOnce({
        user: { ...BASE_USER, status: 'locked' },
        requestId: 'req-lock-ok',
      });
    vi.mocked(usersApi.unlockFirmUser).mockResolvedValueOnce({
      user: { ...BASE_USER, status: 'active' },
      requestId: 'req-unlock-ok',
    });
    vi.mocked(usersApi.deactivateFirmUser).mockResolvedValueOnce({
      user: { ...BASE_USER, status: 'inactive' },
      requestId: 'req-deact-ok',
    });
    vi.mocked(usersApi.activateFirmUser).mockResolvedValueOnce({
      user: { ...BASE_USER, status: 'active' },
      requestId: 'req-act-ok',
    });
    vi.mocked(usersApi.resetFirmUserPassword).mockResolvedValueOnce({
      accepted: true,
      requestId: 'req-reset-ok',
    });

    renderDetail();
    expect(await screen.findByText('Rohan Mehta')).toBeInTheDocument();
    expect(await screen.findByTestId('project-access-list')).toHaveTextContent(
      '65f600000000000000000501',
    );

    // Lock with validation error then 409 error then success
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    const lockDialog = screen.getByRole('dialog');
    await user.click(within(lockDialog).getByRole('button', { name: 'Confirm Lock' }));
    expect(
      await within(lockDialog).findByText(/Reason must be at least 3 characters/i),
    ).toBeInTheDocument();

    await user.type(within(lockDialog).getByLabelText(/Reason/i), 'Security hold');
    await user.click(within(lockDialog).getByRole('button', { name: 'Confirm Lock' }));
    expect(await within(lockDialog).findByTestId('user-lifecycle-dialog-error')).toHaveTextContent(
      'req-lock-409',
    );

    await user.click(within(lockDialog).getByRole('button', { name: 'Confirm Lock' }));
    expect(await screen.findByTestId('user-status-locked')).toHaveTextContent('Locked');

    // Unlock (optional reason)
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm Unlock' }),
    );
    expect(await screen.findByTestId('user-status-active')).toHaveTextContent('Active');

    // Reset password
    await user.click(screen.getByRole('button', { name: 'Reset Password' }));
    const resetDialog = screen.getByRole('dialog');
    await user.type(within(resetDialog).getByLabelText(/Reason/i), 'Credential rotation');
    await user.click(within(resetDialog).getByRole('button', { name: 'Issue Reset Token' }));
    expect(await screen.findByTestId('user-detail-notice')).toHaveTextContent(
      'Password reset token issued out-of-band',
    );

    // Deactivate -> Activate
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const deactDialog = screen.getByRole('dialog');
    await user.type(within(deactDialog).getByLabelText(/Reason/i), 'Left practice');
    await user.click(within(deactDialog).getByRole('button', { name: 'Confirm Deactivation' }));
    expect(await screen.findByTestId('user-status-inactive')).toHaveTextContent('Inactive');

    await user.click(screen.getByRole('button', { name: 'Activate' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm Activation' }),
    );
    expect(await screen.findByTestId('user-status-active')).toHaveTextContent('Active');
  });

  it('handles invited status note, empty project access, profile edit 409 Reload Latest, 404, and 403', async () => {
    const user = userEvent.setup();
    vi.mocked(projectAssignmentsApi.listProjectAssignments).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 50, total: 0, totalPages: 0 },
      requestId: 'req-pa-empty',
    });
    vi.mocked(usersApi.getFirmUser).mockResolvedValueOnce({
      ...BASE_USER,
      status: 'invited',
      assignedProjectIdsCache: [],
      lastLoginAt: null,
    });
    vi.mocked(usersApi.updateFirmUser)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'Duplicate email in firm',
          requestId: 'req-edit-409',
        }),
      )
      .mockResolvedValueOnce({ ...BASE_USER, fullName: 'Rohan Updated' });

    const view = renderDetail();
    expect(await screen.findByTestId('invited-status-note')).toBeInTheDocument();
    expect(await screen.findByTestId('project-access-empty')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Full Name'));
    await user.type(screen.getByLabelText('Full Name'), 'Rohan Updated');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    const editErr = await screen.findByTestId('user-edit-error');
    expect(editErr).toHaveTextContent('req-edit-409');

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(screen.getByTestId('user-detail-notice')).toHaveTextContent('Rohan Updated');
    });
    view.unmount();

    vi.mocked(usersApi.getFirmUser).mockRejectedValueOnce(
      new ApiClientError({ code: 'NOT_FOUND', status: 404, message: 'Resource not found' }),
    );
    const v404 = renderDetail();
    expect(await screen.findByTestId('user-detail-not-found')).toBeInTheDocument();
    v404.unmount();

    vi.mocked(usersApi.getFirmUser).mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Denied',
        requestId: 'req-det-403',
      }),
    );
    renderDetail();
    expect(await screen.findByTestId('user-detail-permission-denied')).toHaveTextContent(
      'req-det-403',
    );
  });
});
