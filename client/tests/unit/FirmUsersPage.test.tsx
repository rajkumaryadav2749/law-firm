import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as usersApi from '@/features/users/usersApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type FirmAuthActor, useAuthStore } from '@/store/authStore';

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

const FIRM_ADMIN_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65f600000000000000000101',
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

const USER_ADMIN_ROW: usersApi.FirmUserDto = {
  id: '65f600000000000000000101',
  firmId: '65f600000000000000000001',
  userType: 'firmAdmin',
  fullName: 'Meera Verma',
  email: 'meera@firma.in',
  mobile: '+919811100001',
  roleTemplateId: '000000000000000000000001',
  status: 'active',
  assignedProjectIdsCache: [],
  mustResetPassword: false,
  lastLoginAt: '2026-12-30T08:15:00.000Z',
  authzVersion: 1,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-30T08:15:00.000Z',
};

const USER_ASSOC_ROW: usersApi.FirmUserDto = {
  id: '65f600000000000000000102',
  firmId: '65f600000000000000000001',
  userType: 'user',
  fullName: 'Rohan Mehta',
  email: 'rohan@firma.in',
  mobile: null,
  roleTemplateId: '000000000000000000000002',
  status: 'invited',
  assignedProjectIdsCache: ['65f600000000000000000501', '65f600000000000000000502'],
  mustResetPassword: true,
  lastLoginAt: null,
  authzVersion: 1,
  createdAt: '2026-12-10T06:00:00.000Z',
  updatedAt: '2026-12-10T06:00:00.000Z',
};

function renderUsersPage(actor: FirmAuthActor = FIRM_ADMIN_ACTOR, path = '/firm/users') {
  useAuthStore.getState().setAuthenticated({ accessToken: 'firm-jwt', actor });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('FirmUsersPage (/firm/users)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('shows loading skeleton, renders table with role/status badges, project access, static badge, and no CSV or IP UI', async () => {
    const user = userEvent.setup();
    let resolveInitial!: (value: usersApi.FirmUserListResponse) => void;
    const pendingPromise = new Promise<usersApi.FirmUserListResponse>((resolve) => {
      resolveInitial = resolve;
    });

    vi.mocked(usersApi.listFirmUsers)
      .mockReturnValueOnce(pendingPromise)
      .mockResolvedValue({
        items: [USER_ASSOC_ROW],
        meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-p2',
      });

    renderUsersPage();

    expect(screen.getByTestId('users-loading-skeleton')).toBeInTheDocument();
    expect(screen.getByTestId('static-firm-badge')).toHaveTextContent(
      'FA · Verma & Associates LLP',
    );
    expect(screen.queryByRole('button', { name: /import|csv|excel/i })).not.toBeInTheDocument();

    resolveInitial({
      items: [USER_ADMIN_ROW, USER_ASSOC_ROW],
      meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
      requestId: 'req-p1',
    });

    expect(await screen.findByText('Meera Verma')).toBeInTheDocument();
    expect(screen.getByText('Rohan Mehta')).toBeInTheDocument();
    expect(screen.getByTestId('user-status-active')).toHaveTextContent('Active');
    expect(screen.getByTestId('user-status-invited')).toHaveTextContent('Invited');
    expect(screen.getByText('All Firm Projects')).toBeInTheDocument();
    expect(screen.getByText('2 assigned')).toBeInTheDocument();
    expect(screen.getByText('Never signed in')).toBeInTheDocument();
    expect(screen.queryByText(/ip address|user agent|device id/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(usersApi.listFirmUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, limit: 10 }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Role'), 'user');
    await waitFor(() => {
      expect(usersApi.listFirmUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, userType: 'user' }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Status'), 'invited');
    await waitFor(() => {
      expect(usersApi.listFirmUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, userType: 'user', status: 'invited' }),
      );
    });

    await user.type(screen.getByLabelText('Search Users'), 'rohan');
    await waitFor(() => {
      expect(usersApi.listFirmUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'rohan' }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Sort'), 'fullName');
    await user.click(screen.getByRole('button', { name: /Sort order:/i }));
    await waitFor(() => {
      expect(usersApi.listFirmUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'fullName', sortOrder: 'asc' }),
      );
    });
  });

  it('renders empty state, error state with requestId + retry, and 403 permission-denied card', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.listFirmUsers)
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
        requestId: 'req-empty',
      })
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Temporary directory failure',
          requestId: 'req-err-500',
        }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'FORBIDDEN',
          status: 403,
          message: 'Firm administrator access is required',
          requestId: 'req-403',
        }),
      );

    renderUsersPage();
    expect(await screen.findByTestId('users-empty-state')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Refresh/i }));
    const errBox = await screen.findByTestId('users-error-state');
    expect(errBox).toHaveTextContent('Temporary directory failure');
    expect(errBox).toHaveTextContent('req-err-500');

    await user.click(within(errBox).getByRole('button', { name: 'Retry' }));
    const deniedBox = await screen.findByTestId('users-permission-denied');
    expect(deniedBox).toHaveTextContent('Access Restricted (403)');
    expect(deniedBox).toHaveTextContent('req-403');
    expect(screen.queryByRole('button', { name: '+ Add / Invite User' })).not.toBeInTheDocument();
  });

  it('validates CreateUserDialog in invite and direct modes, handles 409 conflict, Escape, and submits cleanly', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.listFirmUsers).mockResolvedValue({
      items: [USER_ADMIN_ROW],
      meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
      requestId: 'req-init',
    });
    vi.mocked(usersApi.createFirmUser)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'A user with this email or mobile already exists in this firm',
          requestId: 'req-dup-409',
        }),
      )
      .mockResolvedValueOnce(USER_ASSOC_ROW)
      .mockResolvedValueOnce({ ...USER_ASSOC_ROW, status: 'active' });

    renderUsersPage();
    expect(await screen.findByText('Meera Verma')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Add / Invite User' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Add / Invite User' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText(/import csv|bulk upload/i)).not.toBeInTheDocument();

    // Validation error when contact missing
    await user.type(within(dialog).getByLabelText('Full Name'), 'Rohan Mehta');
    await user.click(within(dialog).getByRole('button', { name: 'Send Invite' }));
    expect(
      await within(dialog).findByText(/Provide at least an email address or a mobile number/i),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Email Address'), 'rohan@firma.in');
    await user.click(within(dialog).getByRole('button', { name: 'Send Invite' }));
    const conflict = await within(dialog).findByTestId('create-user-error');
    expect(conflict).toHaveTextContent('Duplicate Email or Mobile in This Firm');
    expect(conflict).toHaveTextContent('req-dup-409');

    await user.click(within(dialog).getByRole('button', { name: 'Send Invite' }));
    expect(await screen.findByTestId('users-success-banner')).toHaveTextContent(
      'Invited Rohan Mehta',
    );
    await user.click(screen.getByRole('button', { name: 'Dismiss success notice' }));

    // Direct mode password validation + submit
    await user.click(screen.getByRole('button', { name: '+ Add / Invite User' }));
    const directDialog = screen.getByRole('dialog');
    await user.click(
      within(directDialog).getByRole('button', { name: /Create with Temporary Password/i }),
    );
    await user.type(within(directDialog).getByLabelText('Full Name'), 'Kiran Clerk');
    await user.selectOptions(within(directDialog).getByLabelText('Role'), 'staff');
    await user.type(within(directDialog).getByLabelText('Mobile Number'), '+91 98111-33333');
    await user.type(within(directDialog).getByLabelText('Temporary Password'), 'weak');
    await user.click(within(directDialog).getByRole('button', { name: 'Create User' }));
    expect(
      await within(directDialog).findByText(/Temporary password requirement not met/i),
    ).toBeInTheDocument();

    await user.clear(within(directDialog).getByLabelText('Temporary Password'));
    await user.type(within(directDialog).getByLabelText('Temporary Password'), 'Strong#Temp2026!');
    await user.click(within(directDialog).getByRole('button', { name: 'Create User' }));
    await waitFor(() => {
      expect(usersApi.createFirmUser).toHaveBeenLastCalledWith({
        fullName: 'Kiran Clerk',
        userType: 'staff',
        mobile: '+91 98111-33333',
        mode: 'direct',
        initialPassword: 'Strong#Temp2026!',
        mustResetPassword: true,
      });
    });
  });

  it('blocks user and staff from /firm/users and hides Users & Staff link from their sidebar', () => {
    const associateView = renderUsersPage({ ...FIRM_ADMIN_ACTOR, userType: 'user' }, '/firm/users');
    expect(
      screen.getByRole('heading', { level: 1, name: /Unauthorized Route/i }),
    ).toBeInTheDocument();
    associateView.unmount();

    const staffDash = renderUsersPage({ ...FIRM_ADMIN_ACTOR, userType: 'staff' }, '/firm');
    const staffNav = screen.getByRole('navigation', { name: /Staff · Clerk navigation/i });
    expect(within(staffNav).queryByRole('link', { name: 'Users & Staff' })).not.toBeInTheDocument();
    expect(within(staffNav).getByRole('link', { name: 'My Profile' })).toHaveAttribute(
      'href',
      '/firm/profile',
    );
    expect(screen.queryByRole('link', { name: 'Open Users & Staff' })).not.toBeInTheDocument();
    staffDash.unmount();
  });
});
