import { render, screen } from '@testing-library/react';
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

const STAFF_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65f600000000000000000109',
  sessionId: '65f600000000000000000778',
  firmId: '65f600000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'staff',
  roleTemplateId: '000000000000000000000003',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Kiran Clerk',
};

const STAFF_DTO: usersApi.FirmUserDto = {
  id: '65f600000000000000000109',
  firmId: '65f600000000000000000001',
  userType: 'staff',
  fullName: 'Kiran Clerk',
  email: 'kiran@firma.in',
  mobile: '+919811122222',
  roleTemplateId: '000000000000000000000003',
  status: 'active',
  assignedProjectIdsCache: ['65f600000000000000000501'],
  mustResetPassword: false,
  lastLoginAt: '2026-12-30T09:00:00.000Z',
  authzVersion: 1,
  createdAt: '2026-12-01T06:00:00.000Z',
  updatedAt: '2026-12-30T09:00:00.000Z',
};

function renderSelfProfile(actor: FirmAuthActor = STAFF_ACTOR) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'firm-jwt', actor });
  return render(
    <MemoryRouter initialEntries={['/firm/profile']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('FirmSelfProfilePage (/firm/profile)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('allows staff to view read-only role/status/project access, validates contact presence, handles 409, and saves updates', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.getSelfUserProfile).mockResolvedValueOnce(STAFF_DTO);
    vi.mocked(usersApi.updateSelfUserProfile)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'A user with this email already exists in this firm',
          requestId: 'req-self-409',
        }),
      )
      .mockResolvedValueOnce({ ...STAFF_DTO, fullName: 'Kiran Senior Clerk' });

    renderSelfProfile();

    expect(await screen.findByText('Kiran Clerk')).toBeInTheDocument();
    expect(screen.getByTestId('user-role-staff')).toHaveTextContent('Staff (Clerk)');
    expect(screen.getByText('1 assigned')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users & Staff' })).not.toBeInTheDocument();

    // Clearing both email & mobile triggers validation
    await user.clear(screen.getByLabelText('Email Address'));
    await user.clear(screen.getByLabelText('Mobile Number'));
    await user.click(screen.getByRole('button', { name: 'Save Profile' }));
    expect(
      await screen.findByText(/Provide at least an email address or a mobile number/i),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email Address'), 'dup@firma.in');
    await user.clear(screen.getByLabelText('Full Name'));
    await user.type(screen.getByLabelText('Full Name'), 'Kiran Senior Clerk');
    await user.click(screen.getByRole('button', { name: 'Save Profile' }));
    expect(await screen.findByTestId('self-profile-save-error')).toHaveTextContent('req-self-409');

    await user.click(screen.getByRole('button', { name: 'Save Profile' }));
    expect(await screen.findByTestId('self-profile-notice')).toHaveTextContent(
      'Your profile details have been updated.',
    );
  });

  it('renders error state with Retry and recovers cleanly', async () => {
    const user = userEvent.setup();
    vi.mocked(usersApi.getSelfUserProfile)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Profile unavailable',
          requestId: 'req-self-500',
        }),
      )
      .mockResolvedValueOnce({ ...STAFF_DTO, userType: 'firmAdmin' });

    renderSelfProfile({ ...STAFF_ACTOR, userType: 'firmAdmin' });
    const err = await screen.findByTestId('self-profile-error');
    expect(err).toHaveTextContent('req-self-500');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('All Firm Projects')).toBeInTheDocument();
  });
});
