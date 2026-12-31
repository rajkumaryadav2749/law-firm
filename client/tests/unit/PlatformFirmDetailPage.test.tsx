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

const BASE_ID = '65f500000000000000000001';

function makeFirm(
  overrides: Partial<platformFirmsApi.PlatformFirmDto> = {},
): platformFirmsApi.PlatformFirmDto {
  return {
    id: BASE_ID,
    firmCode: 'ALPHA_LAW',
    shortCode: 'ALP',
    legalName: 'Alpha Legal Chambers LLP',
    displayName: 'Alpha Legal',
    status: 'pending',
    onboardedAt: null,
    archivedAt: null,
    createdAt: '2026-12-01T06:00:00.000Z',
    updatedAt: '2026-12-01T06:00:00.000Z',
    ...overrides,
  };
}

function renderDetail(firmId = BASE_ID) {
  useAuthStore.getState().setAuthenticated({ accessToken: 'sa-jwt', actor: PLATFORM_ACTOR });
  return render(
    <MemoryRouter initialEntries={[`/platform/firms/${firmId}`]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('PlatformFirmDetailPage (/platform/firms/:firmId)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().resetAuthState();
  });

  it('allows editing firmCode/shortCode when pending and exposes Activate + Archive actions', async () => {
    const user = userEvent.setup();
    const pendingFirm = makeFirm({ status: 'pending' });
    const updatedPending = makeFirm({
      status: 'pending',
      firmCode: 'ALPHA_V2',
      shortCode: 'AL2',
    });

    vi.mocked(platformFirmsApi.getPlatformFirm).mockResolvedValueOnce(pendingFirm);
    vi.mocked(platformFirmsApi.updatePlatformFirm).mockResolvedValueOnce(updatedPending);
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      requestId: 'aud-empty',
    });

    renderDetail();
    expect(await screen.findByText('Alpha Legal')).toBeInTheDocument();

    const firmCodeInput = screen.getByLabelText('Firm Code');
    const shortCodeInput = screen.getByLabelText('Short Code');
    expect(firmCodeInput).not.toBeDisabled();
    expect(shortCodeInput).not.toBeDisabled();

    expect(screen.getByRole('button', { name: 'Activate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Suspend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();

    await user.clear(firmCodeInput);
    await user.type(firmCodeInput, 'alpha_v2');
    await user.clear(shortCodeInput);
    await user.type(shortCodeInput, 'al2');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByTestId('firm-detail-notice')).toHaveTextContent('ALPHA_V2');
    expect(platformFirmsApi.updatePlatformFirm).toHaveBeenCalledWith(BASE_ID, {
      firmCode: 'ALPHA_V2',
      shortCode: 'AL2',
      legalName: 'Alpha Legal Chambers LLP',
      displayName: 'Alpha Legal',
    });
    expect(screen.getByTestId('audit-empty-state')).toBeInTheDocument();
  });

  it('locks firmCode/shortCode when active, omits them from PATCH, and enforces Suspend dialog warning + reason', async () => {
    const user = userEvent.setup();
    const activeFirm = makeFirm({
      status: 'active',
      onboardedAt: '2026-12-10T06:00:00.000Z',
    });
    const suspendedFirm = makeFirm({
      status: 'suspended',
      onboardedAt: '2026-12-10T06:00:00.000Z',
    });

    vi.mocked(platformFirmsApi.getPlatformFirm).mockResolvedValueOnce(activeFirm);
    vi.mocked(platformFirmsApi.updatePlatformFirm).mockResolvedValueOnce({
      ...activeFirm,
      displayName: 'Alpha Chambers',
    });
    vi.mocked(platformFirmsApi.suspendPlatformFirm).mockResolvedValueOnce(suspendedFirm);
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents).mockResolvedValue({
      items: [
        {
          id: 'aud-1',
          firmId: null,
          actorType: 'platformAdmin',
          actorUserId: PLATFORM_ACTOR.actorId,
          actorRole: 'platformAdmin',
          action: 'platform_firm.updated',
          targetType: 'platform_firm',
          targetId: BASE_ID,
          summary: 'Updated display name',
          before: { displayName: 'Alpha Legal', ipAddress: '10.0.0.1' },
          after: { displayName: 'Alpha Chambers', userAgent: 'SecretAgent/1.0' },
          requestId: 'req-aud-1',
          createdAt: '2026-12-11T06:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 10, total: 11, totalPages: 2 },
      requestId: 'req-aud-list',
    });

    renderDetail();
    expect(await screen.findByTestId('firm-status-active')).toHaveTextContent('Active');

    expect(screen.getByLabelText('Firm Code')).toBeDisabled();
    expect(screen.getByLabelText('Short Code')).toBeDisabled();
    expect(screen.getAllByText(/Immutable after activation/i).length).toBeGreaterThanOrEqual(2);

    // Defensive OOS-16 verification: zero IP / User-Agent / Device columns or leaked keys rendered
    expect(
      screen.queryByRole('columnheader', { name: /ip|device|agent/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/10\.0\.0\.1/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SecretAgent/)).not.toBeInTheDocument();
    expect(screen.getByText(/displayName: Alpha Legal → Alpha Chambers/)).toBeInTheDocument();

    // Update displayName only — firmCode/shortCode omitted
    const displayInput = screen.getByLabelText('Display Name');
    await user.clear(displayInput);
    await user.type(displayInput, 'Alpha Chambers');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => {
      expect(platformFirmsApi.updatePlatformFirm).toHaveBeenCalledWith(BASE_ID, {
        legalName: 'Alpha Legal Chambers LLP',
        displayName: 'Alpha Chambers',
      });
    });

    // Audit pagination
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(platformFirmsApi.listPlatformFirmAuditEvents).toHaveBeenLastCalledWith(BASE_ID, {
        page: 2,
        limit: 10,
      });
    });

    // Suspend dialog warning + mandatory reason
    await user.click(screen.getByRole('button', { name: 'Suspend' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(/Immediately revokes all active firm user sessions/i);

    await user.click(within(dialog).getByRole('button', { name: 'Confirm Suspension' }));
    expect(
      await within(dialog).findByText(/Reason must be at least 3 characters/i),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Reason/i), 'Audit compliance pause');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Suspension' }));

    expect(await screen.findByTestId('firm-status-suspended')).toHaveTextContent('Suspended');
    expect(platformFirmsApi.suspendPlatformFirm).toHaveBeenCalledWith(BASE_ID, {
      reason: 'Audit compliance pause',
    });
  });

  it('supports Reactivate on suspended firms and shows read-only notice with zero mutation buttons when archived', async () => {
    const user = userEvent.setup();
    vi.mocked(platformFirmsApi.getPlatformFirm).mockResolvedValueOnce(
      makeFirm({ status: 'suspended', onboardedAt: '2026-12-10T06:00:00.000Z' }),
    );
    vi.mocked(platformFirmsApi.reactivatePlatformFirm).mockResolvedValueOnce(
      makeFirm({ status: 'active', onboardedAt: '2026-12-10T06:00:00.000Z' }),
    );
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      requestId: 'aud-none',
    });

    const firstView = renderDetail();
    expect(await screen.findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/i), 'Compliance cleared');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Reactivation' }));
    expect(await screen.findByTestId('firm-status-active')).toHaveTextContent('Active');
    firstView.unmount();

    vi.mocked(platformFirmsApi.getPlatformFirm).mockResolvedValueOnce(
      makeFirm({
        status: 'archived',
        onboardedAt: '2026-12-10T06:00:00.000Z',
        archivedAt: '2026-12-20T06:00:00.000Z',
      }),
    );
    renderDetail();
    expect(await screen.findByTestId('archived-readonly-notice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Activate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Suspend' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    expect(screen.getByLabelText('Legal Name')).toBeDisabled();
  });

  it('renders clean 404 not-found and 403 permission-denied states', async () => {
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      requestId: 'aud-none',
    });
    vi.mocked(platformFirmsApi.getPlatformFirm).mockRejectedValueOnce(
      new ApiClientError({
        code: 'NOT_FOUND',
        status: 404,
        message: 'Firm not found',
        requestId: 'req-404',
      }),
    );

    const view404 = renderDetail('65f500000000000000000999');
    expect(await screen.findByTestId('firm-detail-not-found')).toBeInTheDocument();
    view404.unmount();

    vi.mocked(platformFirmsApi.getPlatformFirm).mockRejectedValueOnce(
      new ApiClientError({
        code: 'FORBIDDEN',
        status: 403,
        message: 'Forbidden',
        requestId: 'req-403',
      }),
    );
    const view403 = renderDetail();
    const denied = await screen.findByTestId('firm-detail-permission-denied');
    expect(denied).toHaveTextContent('Access Restricted (403)');
    expect(denied).toHaveTextContent('req-403');
    view403.unmount();

    vi.mocked(platformFirmsApi.getPlatformFirm)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Server hiccup',
          requestId: 'req-500',
        }),
      )
      .mockResolvedValueOnce(makeFirm({ status: 'pending' }));
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents)
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'INTERNAL_ERROR',
          status: 500,
          message: 'Audit offline',
          requestId: 'req-aud-500',
        }),
      )
      .mockResolvedValueOnce({
        items: [
          {
            id: 'aud-created',
            firmId: null,
            actorType: 'platformAdmin',
            actorUserId: PLATFORM_ACTOR.actorId,
            actorRole: 'platformAdmin',
            action: 'platform_firm.created',
            targetType: 'platform_firm',
            targetId: BASE_ID,
            summary: 'Created firm',
            before: null,
            after: { status: 'pending', nested: { ok: true }, ip: '9.9.9.9' },
            requestId: 'req-aud-c',
            createdAt: 'not-a-date',
          },
        ],
        meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        requestId: 'req-aud-ok',
      });

    renderDetail();
    const errCard = await screen.findByTestId('firm-detail-error');
    expect(errCard).toHaveTextContent('Server hiccup');
    await userEvent.setup().click(within(errCard).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Alpha Legal')).toBeInTheDocument();

    const auditErr = await screen.findByTestId('audit-error-state');
    expect(auditErr).toHaveTextContent('Audit offline');
    await userEvent.setup().click(within(auditErr).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('platform_firm.created')).toBeInTheDocument();
    expect(screen.queryByText(/9\.9\.9\.9/)).not.toBeInTheDocument();
  });

  it('covers Archive dialog, Activate dialog, 409 save conflict Reload Latest, and Refresh buttons', async () => {
    const user = userEvent.setup();
    vi.mocked(platformFirmsApi.getPlatformFirm).mockResolvedValue(makeFirm({ status: 'pending' }));
    vi.mocked(platformFirmsApi.updatePlatformFirm).mockRejectedValueOnce(
      new ApiClientError({
        code: 'CONFLICT_STALE_VERSION',
        status: 409,
        message: 'Record changed concurrently',
        requestId: 'req-edit-409',
      }),
    );
    vi.mocked(platformFirmsApi.activatePlatformFirm).mockResolvedValueOnce(
      makeFirm({ status: 'active', onboardedAt: '2026-12-10T06:00:00.000Z' }),
    );
    vi.mocked(platformFirmsApi.archivePlatformFirm).mockResolvedValueOnce(
      makeFirm({ status: 'archived', archivedAt: '2026-12-20T06:00:00.000Z' }),
    );
    vi.mocked(platformFirmsApi.listPlatformFirmAuditEvents).mockResolvedValue({
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      requestId: 'aud-none',
    });

    renderDetail();
    expect(await screen.findByText('Alpha Legal')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    const conflict = await screen.findByTestId('firm-edit-error');
    expect(conflict).toHaveTextContent('req-edit-409');
    await user.click(within(conflict).getByRole('button', { name: 'Reload Latest' }));
    expect(await screen.findByText('Alpha Legal')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Alpha Legal')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refresh Audit' }));

    await user.click(screen.getByRole('button', { name: 'Activate' }));
    const actDialog = screen.getByRole('dialog');
    await user.click(within(actDialog).getByRole('button', { name: 'Confirm Activation' }));
    expect(await screen.findByTestId('firm-status-active')).toHaveTextContent('Active');

    await user.click(screen.getByRole('button', { name: 'Archive' }));
    const archDialog = screen.getByRole('dialog');
    expect(archDialog).toHaveTextContent(/Terminal state/i);
    await user.type(within(archDialog).getByLabelText(/Reason/i), 'Wound up permanently');
    await user.click(within(archDialog).getByRole('button', { name: 'Confirm Archive' }));
    expect(await screen.findByTestId('firm-status-archived')).toHaveTextContent('Archived');
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('firm-detail-notice')).not.toBeInTheDocument();
  });
});
