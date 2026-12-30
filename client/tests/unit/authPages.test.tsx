import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/App';
import * as authApi from '@/features/auth/authApi';
import { sanitizeRedirectPath } from '@/features/auth/authSchemas';
import { ApiClientError } from '@/lib/apiClient';
import { AppRoutes } from '@/routes/AppRoutes';
import { ProtectedRoute } from '@/routes/ProtectedRoute';
import { type FirmAuthActor, type PlatformAdminAuthActor, useAuthStore } from '@/store/authStore';

vi.mock('@/features/auth/authApi', () => ({
  loginFirm: vi.fn(),
  loginPlatformAdmin: vi.fn(),
  refreshSession: vi.fn(),
  logoutSession: vi.fn(),
  fetchCurrentActor: vi.fn(),
  requestPasswordReset: vi.fn(),
  confirmPasswordReset: vi.fn(),
  acceptInvite: vi.fn(),
}));

const FIRM_ACTOR: FirmAuthActor = {
  actorType: 'firmUser',
  actorId: '65f000000000000000000101',
  sessionId: '65f000000000000000000777',
  firmId: '65f000000000000000000001',
  firmCode: 'FA',
  firmDisplayName: 'Verma & Associates LLP',
  userType: 'firmAdmin',
  roleTemplateId: '65f000000000000000000010',
  authzVersion: 1,
  mustResetPassword: false,
  fullName: 'Meera Verma',
};

const PLATFORM_ACTOR: PlatformAdminAuthActor = {
  actorType: 'platformAdmin',
  actorId: '65f000000000000000000901',
  sessionId: '65f000000000000000000888',
  firmId: null,
  authzVersion: 1,
  mustResetPassword: false,
  adminName: 'Root Platform Admin',
  mfaEnabled: true,
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('auth pages, flows, and ProtectedRoute', () => {
  beforeEach(() => {
    useAuthStore.getState().resetAuthState();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('validates sanitizeRedirectPath against open redirects', () => {
    expect(sanitizeRedirectPath('/firm/projects?tab=1')).toBe('/firm/projects?tab=1');
    expect(sanitizeRedirectPath('//evil.example')).toBe('/firm');
    expect(sanitizeRedirectPath('https://evil.example')).toBe('/firm');
    expect(sanitizeRedirectPath('/\\evil')).toBe('/firm');
    expect(sanitizeRedirectPath(null, '/platform')).toBe('/platform');
  });

  it('handles firm login validation, password toggle, success -> /firm + sign out, and error states', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.loginFirm).mockResolvedValueOnce({
      accessToken: 'jwt-firm-1',
      actor: FIRM_ACTOR,
    });
    vi.mocked(authApi.logoutSession).mockResolvedValueOnce({ loggedOut: true });

    renderAt('/login');

    // Validation errors on empty submit
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(/Firm Code must be 2–20 chars/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Firm Code'), 'fa');
    await user.type(screen.getByLabelText('Email or Mobile'), 'meera@chambers.in');
    await user.type(screen.getByLabelText('Password'), 'FirmA#Pass2026');

    const pwInput = screen.getByLabelText('Password');
    expect(pwInput).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pwInput).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(pwInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: /Firm Admin — Dashboard/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('static-firm-badge')).toHaveTextContent(
      'FA · Verma & Associates LLP',
    );
    expect(screen.queryByRole('region', { name: /DEMO 1 panel preview/i })).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await user.click(screen.getByRole('button', { name: /Sign out/i }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Sign in to Law Firm Workspace/i }),
    ).toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('routes ACCOUNT_INACTIVE and FIRM_SUSPENDED to /account-disabled and surfaces 401/429 banners', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.loginFirm)
      .mockRejectedValueOnce(
        new ApiClientError({ code: 'UNAUTHORIZED', status: 401, message: 'Invalid credentials' }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({ code: 'RATE_LIMITED', status: 429, message: 'Account locked' }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({
          code: 'ACCOUNT_INACTIVE',
          status: 401,
          message: 'Account deactivated',
        }),
      );

    const firstView = renderAt('/login');
    await user.type(screen.getByLabelText('Firm Code'), 'FA');
    await user.type(screen.getByLabelText('Email or Mobile'), 'meera@chambers.in');
    await user.type(screen.getByLabelText('Password'), 'Wrong#Pass2026');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('auth-error-banner')).toHaveTextContent('Invalid credentials');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByTestId('auth-error-banner')).toHaveTextContent('Account locked');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Account Unavailable/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('Account deactivated')).toBeInTheDocument();

    firstView.unmount();
    useAuthStore.getState().resetAuthState();
    vi.mocked(authApi.loginFirm).mockRejectedValueOnce(
      new ApiClientError({ code: 'FIRM_SUSPENDED', status: 403, message: 'Firm suspended' }),
    );
    renderAt('/login');
    await user.type(screen.getByLabelText('Firm Code'), 'FS');
    await user.type(screen.getByLabelText('Email or Mobile'), 'a@b.in');
    await user.type(screen.getByLabelText('Password'), 'Valid#Pass2026');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Firm Workspace Suspended/i }),
    ).toBeInTheDocument();
  });

  it('signs in Super Admin on /platform/login without firm code and enforces logout fallback', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.loginPlatformAdmin).mockResolvedValueOnce({
      accessToken: 'jwt-sa-1',
      actor: PLATFORM_ACTOR,
    });
    vi.mocked(authApi.logoutSession).mockRejectedValueOnce(new Error('network gone'));

    renderAt('/platform/login');
    expect(screen.queryByLabelText('Firm Code')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Administrator Email'), 'root@platform.in');
    await user.type(screen.getByLabelText('Password'), 'Admin#Pass2026');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    await user.click(screen.getByRole('button', { name: /Sign in to Platform Portal/i }));

    expect(
      await screen.findByRole('heading', { level: 1, name: /Super Admin — Platform Overview/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('platform-scope-badge')).toHaveTextContent('GLOBAL PLATFORM SCOPE');

    await user.click(screen.getByRole('button', { name: /Sign out/i }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Platform Administrator Sign In/i }),
    ).toBeInTheDocument();
  });

  it('handles forgot password, reset password, and accept invite flows cleanly', async () => {
    const user = userEvent.setup();
    vi.mocked(authApi.requestPasswordReset).mockResolvedValue({ accepted: true });
    vi.mocked(authApi.confirmPasswordReset).mockResolvedValue({ reset: true });
    vi.mocked(authApi.acceptInvite).mockResolvedValue({ activated: true });

    const r1 = renderAt('/forgot-password');
    await user.type(screen.getByLabelText('Firm Code'), 'FA');
    await user.type(screen.getByLabelText('Email or Mobile'), 'ghost@firm.in');
    await user.click(screen.getByRole('button', { name: /Request Reset Token/i }));
    expect(
      await screen.findByText(/If an eligible account exists, password reset instructions/i),
    ).toBeInTheDocument();
    r1.unmount();

    const r2 = renderAt('/reset-password?actor=firmUser&firmCode=fa&token=tok-123');
    await user.type(screen.getByLabelText('New Password'), 'weak');
    await user.type(screen.getByLabelText('Confirm New Password'), 'mismatch');
    await user.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText(/Password must be at least 10 characters/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText('New Password'));
    await user.clear(screen.getByLabelText('Confirm New Password'));
    await user.type(screen.getByLabelText('New Password'), 'Strong#NewPass2027');
    await user.type(screen.getByLabelText('Confirm New Password'), 'Strong#NewPass2027');
    await user.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText(/password has been updated/i)).toBeInTheDocument();
    r2.unmount();

    renderAt('/accept-invite?actor=firmUser&firmCode=FA&token=inv-123');
    await user.type(screen.getByLabelText('Create Password'), 'Strong#Invite2027');
    await user.type(screen.getByLabelText('Confirm Password'), 'Strong#Invite2027');
    await user.click(screen.getByRole('button', { name: 'Activate Account' }));
    expect(await screen.findByText(/Account activated/i)).toBeInTheDocument();
  });

  it('enforces ProtectedRoute redirects for unauthenticated, expired, disabled, cross-panel, and role checks', () => {
    const u1 = renderAt('/firm');
    expect(
      screen.getByRole('heading', { level: 1, name: /Sign in to Law Firm Workspace/i }),
    ).toBeInTheDocument();
    u1.unmount();

    const u2 = renderAt('/platform');
    expect(
      screen.getByRole('heading', { level: 1, name: /Platform Administrator Sign In/i }),
    ).toBeInTheDocument();
    u2.unmount();

    useAuthStore.getState().clearSession('expired');
    const u3 = renderAt('/firm');
    expect(screen.getByRole('heading', { level: 1, name: /Session Expired/i })).toBeInTheDocument();
    u3.unmount();

    useAuthStore.getState().clearSession('disabled');
    const u4 = renderAt('/firm');
    expect(
      screen.getByRole('heading', { level: 1, name: /Account Unavailable/i }),
    ).toBeInTheDocument();
    u4.unmount();

    useAuthStore.getState().setAuthenticated({ accessToken: 't1', actor: FIRM_ACTOR });
    const u5 = renderAt('/platform');
    expect(
      screen.getByRole('heading', { level: 1, name: /Unauthorized Route/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Return to My Workspace/i })).toHaveAttribute(
      'href',
      '/firm',
    );
    u5.unmount();

    useAuthStore.getState().setAuthenticated({ accessToken: 't2', actor: PLATFORM_ACTOR });
    const u6 = renderAt('/firm');
    expect(
      screen.getByRole('heading', { level: 1, name: /Unauthorized Route/i }),
    ).toBeInTheDocument();
    u6.unmount();

    useAuthStore.getState().setAuthenticated({
      accessToken: 't3',
      actor: { ...FIRM_ACTOR, userType: 'staff' },
    });
    render(
      <MemoryRouter initialEntries={['/admin-only']}>
        <Routes>
          <Route
            path="/admin-only"
            element={
              <ProtectedRoute allowedActorTypes={['firmUser']} allowedUserTypes={['firmAdmin']}>
                <div>Secret Admin</div>
              </ProtectedRoute>
            }
          />
          <Route path="/unauthorized" element={<div>Denied Panel</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Denied Panel')).toBeInTheDocument();
  });

  it('covers HomeRedirect, App wrapper, unauthorized unauthenticated state, and platform/token error paths', async () => {
    const user = userEvent.setup();

    // App wrapper (BrowserRouter)
    const appView = render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: /Sign in to Law Firm Workspace/i }),
    ).toBeInTheDocument();
    appView.unmount();

    // HomeRedirect authenticated firmUser & platformAdmin
    useAuthStore.getState().setAuthenticated({ accessToken: 't-f', actor: FIRM_ACTOR });
    const homeFirm = renderAt('/');
    expect(
      screen.getByRole('heading', { level: 1, name: /Firm Admin — Dashboard/i }),
    ).toBeInTheDocument();
    homeFirm.unmount();

    useAuthStore.getState().setAuthenticated({ accessToken: 't-p', actor: PLATFORM_ACTOR });
    const homePlatform = renderAt('/');
    expect(
      screen.getByRole('heading', { level: 1, name: /Super Admin — Platform Overview/i }),
    ).toBeInTheDocument();
    homePlatform.unmount();

    useAuthStore.getState().resetAuthState();
    const unauthView = renderAt('/unauthorized');
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/login');
    unauthView.unmount();

    // Platform login error & ACCOUNT_INACTIVE
    vi.mocked(authApi.loginPlatformAdmin)
      .mockRejectedValueOnce(
        new ApiClientError({ code: 'UNAUTHORIZED', status: 401, message: 'Bad SA creds' }),
      )
      .mockRejectedValueOnce(
        new ApiClientError({ code: 'ACCOUNT_INACTIVE', status: 401, message: 'SA disabled' }),
      );
    const saView = renderAt('/platform/login');
    await user.type(screen.getByLabelText('Administrator Email'), 'root@platform.in');
    await user.type(screen.getByLabelText('Password'), 'Wrong#Pass2026');
    await user.click(screen.getByRole('button', { name: /Sign in to Platform Portal/i }));
    expect(await screen.findByTestId('auth-error-banner')).toHaveTextContent('Bad SA creds');
    await user.click(screen.getByRole('button', { name: /Sign in to Platform Portal/i }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Account Unavailable/i }),
    ).toBeInTheDocument();
    saView.unmount();

    // Forgot/Reset/Invite Super Admin toggle & error paths
    vi.mocked(authApi.requestPasswordReset)
      .mockRejectedValueOnce(
        new ApiClientError({ code: 'RATE_LIMITED', status: 429, message: 'Too many resets' }),
      )
      .mockResolvedValueOnce({ accepted: true });
    const forgotView = renderAt('/forgot-password');
    await user.click(screen.getByRole('button', { name: 'Super Admin' }));
    await user.type(screen.getByLabelText('Administrator Email'), 'root@platform.in');
    await user.click(screen.getByRole('button', { name: /Request Reset Token/i }));
    expect(await screen.findByText('Too many resets')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Request Reset Token/i }));
    expect(await screen.findByText(/Enter Reset Token/i)).toBeInTheDocument();
    forgotView.unmount();

    vi.mocked(authApi.confirmPasswordReset).mockRejectedValueOnce(
      new ApiClientError({ code: 'UNAUTHORIZED', status: 401, message: 'Token expired' }),
    );
    const resetView = renderAt('/reset-password');
    await user.click(screen.getByRole('button', { name: 'Super Admin' }));
    await user.type(screen.getByLabelText('Reset Token'), 'expired-tok');
    await user.type(screen.getByLabelText('New Password'), 'Strong#NewPass2027');
    await user.type(screen.getByLabelText('Confirm New Password'), 'Strong#NewPass2027');
    await user.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText('Token expired')).toBeInTheDocument();
    resetView.unmount();

    vi.mocked(authApi.acceptInvite).mockRejectedValueOnce(
      new ApiClientError({ code: 'UNAUTHORIZED', status: 401, message: 'Invite invalid' }),
    );
    const inviteView = renderAt('/accept-invite');
    await user.click(screen.getByRole('button', { name: 'Super Admin' }));
    await user.type(screen.getByLabelText('Invite Token'), 'bad-inv');
    await user.type(screen.getByLabelText('Create Password'), 'Strong#Invite2027');
    await user.type(screen.getByLabelText('Confirm Password'), 'Strong#Invite2027');
    await user.click(screen.getByRole('button', { name: 'Activate Account' }));
    expect(await screen.findByText('Invite invalid')).toBeInTheDocument();
    inviteView.unmount();
  });
});
