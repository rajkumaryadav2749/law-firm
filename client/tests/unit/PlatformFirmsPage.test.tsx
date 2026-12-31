import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as platformFirmsApi from '@/features/platform-firms/platformFirmsApi';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { type PlatformAdminAuthActor, useAuthStore } from '@/store/authStore';

vi.mock('@/features/platform-firms/platformFirmsApi', () => ({
  listPlatformFirms: vi.fn(),
  getPlatformFirm: vi.fn(),
  createPlatformFirm: vi.fn(),
  updatePlatformFirm: vi.fn(),
  activatePlatformFirm: vi.fn(),
  suspendPlatformFirm: vi.fn(),
  reactivatePlatformFirm: vi.fn(),
  archivePlatformFirm: vi.fn(),
  listPlatformFirmAuditEvents: vi.fn(),
}));

const PLATFORM_ACTOR: PlatformAdminAuthActor = {
  actorType: 'platformAdmin',
  actorId: '65f500000000000000000901',
  sessionId: '65f500000000000000000888',
  firmId: null,
  authzVersion: 1,
  mustResetPassword: false,
  adminName: 'Root Admin',
  mfaEnabled: true,
};

const FIRM_A: platformFirmsApi.PlatformFirmDto = {
  id: '65f500000000000000000001',
  firmCode: 'ALPHA_LAW',
  shortCode: 'ALP',
  legalName: 'Alpha Legal Chambers LLP',
  displayName: 'Alpha Legal',
  status: 'active',
  onboardedAt: '2026-12-01T06:00:00.000Z',
  archivedAt: null,
  createdAt: '2026-11-30T06:00:00.000Z',
  updatedAt: '2026-12-01T06:00:00.000Z',
};

const FIRM_B: platformFirmsApi.PlatformFirmDto = {
  id: '65f500000000000000000002',
  firmCode: 'BETA_LAW',
  shortCode: 'BET',
  legalName: 'Beta Chambers LLP',
  displayName: 'Beta Chambers',
  status: 'pending',
  onboardedAt: null,
  archivedAt: null,
  createdAt: '2026-12-15T06:00:00.000Z',
  updatedAt: '2026-12-15T06:00:00.000Z',
};

function renderFirmsPage() {
  useAuthStore.getState().setAuthenticated({ accessToken: 'sa-jwt', actor: PLATFORM_ACTOR });
  return render(
    <MemoryRouter initialEntries={['/platform/firms']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('PlatformFirmsPage (/platform/firms)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('shows loading skeleton, renders firm rows with icon+text badges, supports filters/pagination, and keeps zero firm switcher', async () => {
    const user = userEvent.setup();
    let resolveInitial!: (value: platformFirmsApi.PlatformFirmListResponse) => void;
    const pendingPromise = new Promise<platformFirmsApi.PlatformFirmListResponse>((resolve) => {
      resolveInitial = resolve;
    });

    vi.mocked(platformFirmsApi.listPlatformFirms)
      .mockReturnValueOnce(pendingPromise)
      .mockResolvedValue({
        items: [FIRM_B],
        meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-p2',
      });

    renderFirmsPage();

    expect(screen.getByTestId('firms-loading-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('static-firm-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('platform-scope-badge')).toHaveTextContent('GLOBAL PLATFORM SCOPE');

    resolveInitial({
      items: [FIRM_A, FIRM_B],
      meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
      requestId: 'req-p1',
    });

    expect(await screen.findByText('ALPHA_LAW')).toBeInTheDocument();
    expect(screen.getByText('BETA_LAW')).toBeInTheDocument();
    expect(screen.getByTestId('firm-status-active')).toHaveTextContent('Active');
    expect(screen.getByTestId('firm-status-pending')).toHaveTextContent('Pending');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirms).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, limit: 10 }),
      );
    });

    await user.selectOptions(screen.getByLabelText('Status'), 'pending');
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirms).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, status: 'pending' }),
      );
    });

    await user.type(screen.getByLabelText('Search Firms'), 'beta');
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirms).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 1, status: 'pending', search: 'beta' }),
      );
    });
  });

  it('renders empty state, error state with requestId + retry, and 403 permission-denied state', async () => {
    const user = userEvent.setup();
    vi.mocked(platformFirmsApi.listPlatformFirms)
      .mockResolvedValueOnce({
        items: [],
        meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
        requestId: 'req-empty',
      })
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Temporary registry failure',
          requestId: 'req-err-500',
        }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'FORBIDDEN',
          status: 403,
          message: 'Missing manageFirms permission',
          requestId: 'req-403',
        }),
      );

    renderFirmsPage();
    expect(await screen.findByTestId('firms-empty-state')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Refresh/i }));
    const errBox = await screen.findByTestId('firms-error-state');
    expect(errBox).toHaveTextContent('Temporary registry failure');
    expect(errBox).toHaveTextContent('req-err-500');

    await user.click(within(errBox).getByRole('button', { name: 'Retry' }));
    const deniedBox = await screen.findByTestId('firms-permission-denied');
    expect(deniedBox).toHaveTextContent('Access Restricted (403)');
    expect(deniedBox).toHaveTextContent('req-403');
    expect(screen.queryByRole('button', { name: '+ Onboard Firm' })).not.toBeInTheDocument();
  });

  it('validates onboarding modal, surfaces 409 duplicate conflict with requestId, handles Escape, and creates firm', async () => {
    const user = userEvent.setup();
    vi.mocked(platformFirmsApi.listPlatformFirms).mockResolvedValue({
      items: [FIRM_A],
      meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
      requestId: 'req-1',
    });
    vi.mocked(platformFirmsApi.createPlatformFirm)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'CONFLICT_STALE_VERSION',
          status: 409,
          message: 'A firm with this firmCode already exists',
          requestId: 'req-dup-409',
        }),
      )
      .mockResolvedValueOnce(FIRM_B);

    renderFirmsPage();
    expect(await screen.findByText('ALPHA_LAW')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Onboard Firm' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Escape closes dialog
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Onboard Firm' }));
    const reopened = screen.getByRole('dialog');

    // Validation errors
    await user.click(within(reopened).getByRole('button', { name: 'Create Firm' }));
    expect(await within(reopened).findByText(/Firm Code must be 2–20/i)).toBeInTheDocument();

    await user.type(within(reopened).getByLabelText('Firm Code'), 'beta_law');
    await user.type(within(reopened).getByLabelText('Short Code'), 'bet');
    await user.type(within(reopened).getByLabelText('Legal Name'), 'Beta Chambers LLP');

    // First submit returns 409 conflict
    await user.click(within(reopened).getByRole('button', { name: 'Create Firm' }));
    const conflictBanner = await within(reopened).findByTestId('onboard-firm-error');
    expect(conflictBanner).toHaveTextContent('Duplicate Firm Code Conflict');
    expect(conflictBanner).toHaveTextContent('req-dup-409');

    // Second submit succeeds
    await user.click(within(reopened).getByRole('button', { name: 'Create Firm' }));
    expect(await screen.findByTestId('firms-success-banner')).toHaveTextContent(
      'Firm BETA_LAW (Beta Chambers) created in pending status.',
    );
    expect(platformFirmsApi.createPlatformFirm).toHaveBeenLastCalledWith({
      firmCode: 'BETA_LAW',
      shortCode: 'BET',
      legalName: 'Beta Chambers LLP',
      activateImmediately: false,
    });

    // Dismiss notice and test sort/clear-filter controls
    await user.click(screen.getByRole('button', { name: 'Dismiss success notice' }));
    expect(screen.queryByTestId('firms-success-banner')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Sort By'), 'firmCode');
    await user.click(screen.getByRole('button', { name: /Sort order:/i }));
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirms).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'firmCode', sortOrder: 'asc' }),
      );
    });

    vi.mocked(platformFirmsApi.listPlatformFirms).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      requestId: 'req-empty-filter',
    });
    await user.type(screen.getByLabelText('Search Firms'), 'nomatch');
    expect(await screen.findByRole('button', { name: 'Clear Filters' })).toBeInTheDocument();
    vi.mocked(platformFirmsApi.listPlatformFirms).mockResolvedValue({
      items: [FIRM_A],
      meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
      requestId: 'req-cleared',
    });
    await user.click(screen.getByRole('button', { name: 'Clear Filters' }));
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirms).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: '', status: '' }),
      );
    });
  });

  it('supports onboarding with displayName, reason, and immediate activation plus Previous pagination', async () => {
    const user = userEvent.setup();
    vi.mocked(platformFirmsApi.listPlatformFirms)
      .mockResolvedValueOnce({
        items: [FIRM_A],
        meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-p1',
      })
      .mockResolvedValueOnce({
        items: [FIRM_B],
        meta: { page: 2, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-p2',
      })
      .mockResolvedValueOnce({
        items: [FIRM_A],
        meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-p1-back',
      })
      .mockResolvedValue({
        items: [FIRM_A],
        meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
        requestId: 'req-final',
      });
    vi.mocked(platformFirmsApi.createPlatformFirm).mockResolvedValueOnce(FIRM_A);

    renderFirmsPage();
    expect(await screen.findByText('ALPHA_LAW')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('BETA_LAW')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('ALPHA_LAW')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Onboard Firm' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Firm Code'), 'GAMMA');
    await user.type(within(dialog).getByLabelText('Short Code'), 'GAM');
    await user.type(within(dialog).getByLabelText('Legal Name'), 'Gamma Legal LLP');
    await user.type(within(dialog).getByLabelText(/Display Name/i), 'Gamma Legal');
    await user.type(within(dialog).getByLabelText(/Onboarding Notes/i), 'Pilot firm');
    await user.click(within(dialog).getByLabelText(/Activate immediately/i));
    await user.click(within(dialog).getByRole('button', { name: 'Create Firm' }));

    await waitFor(() => {
      expect(platformFirmsApi.createPlatformFirm).toHaveBeenCalledWith({
        firmCode: 'GAMMA',
        shortCode: 'GAM',
        legalName: 'Gamma Legal LLP',
        displayName: 'Gamma Legal',
        reason: 'Pilot firm',
        activateImmediately: true,
      });
    });
  });
});
