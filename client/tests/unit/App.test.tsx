import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clientEnv } from '@/config/env';
import { getIndianFinancialYearInfo, STATIC_FIRM_BADGE } from '@/config/panels';
import { AppRoutes } from '@/routes/AppRoutes';
import { useAuthStore } from '@/store/authStore';
import { useUiStore } from '@/store/uiStore';

function renderPrototype() {
  return render(
    <MemoryRouter initialEntries={['/prototype']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('DEMO 1 4-panel prototype shell (/prototype)', () => {
  beforeEach(() => {
    useUiStore.getState().resetUiState();
    useAuthStore.getState().resetAuthState();
  });

  afterEach(() => {
    vi.doUnmock('@/config/env');
    vi.resetModules();
  });

  it('renders Firm Admin default shell with static Firm Badge, no switcher combobox, FY pill, and 10 KPIs', () => {
    renderPrototype();

    expect(screen.getByText(clientEnv.VITE_APP_NAME)).toBeInTheDocument();
    expect(screen.getByTestId('prototype-banner')).toBeInTheDocument();
    expect(screen.getByTestId('static-firm-badge')).toHaveTextContent(STATIC_FIRM_BADGE.label);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByTestId('fy-badge')).toHaveTextContent(/FY \d{4}-\d{2} · Apr–Mar/);
    expect(
      screen.getByRole('heading', { level: 1, name: /Firm Admin — Dashboard/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('kpi-card')).toHaveLength(10);
  });

  it('switches cleanly across all 4 panels enforcing panel boundaries in navigation and KPI counts', async () => {
    const user = userEvent.setup();
    renderPrototype();

    const panelSwitcher = screen.getByRole('region', { name: /DEMO 1 panel preview selector/i });

    await user.click(within(panelSwitcher).getByRole('button', { name: 'Super Admin' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /Super Admin — Platform Overview/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('platform-scope-badge')).toHaveTextContent('GLOBAL PLATFORM SCOPE');
    expect(screen.queryByTestId('static-firm-badge')).not.toBeInTheDocument();
    expect(screen.getByText(/allowGroupFinanceSummary: true/i)).toBeInTheDocument();

    await user.click(within(panelSwitcher).getByRole('button', { name: 'User' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /User · Associate — Dashboard/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('kpi-card')).toHaveLength(8);
    expect(screen.queryByRole('button', { name: 'Users & Matrix' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Firm Settings' })).not.toBeInTheDocument();

    await user.click(within(panelSwitcher).getByRole('button', { name: 'Staff' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /Staff · Clerk — Dashboard/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('kpi-card')).toHaveLength(7);
    expect(screen.queryByRole('button', { name: 'Counsel Payouts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Users & Matrix' })).not.toBeInTheDocument();
  });

  it('updates active view heading and planned route when clicking a sidebar item', async () => {
    const user = userEvent.setup();
    renderPrototype();

    await user.click(screen.getByRole('button', { name: 'Cause List' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /Firm Admin — Cause List/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Mock navigation preview only/i)).toBeInTheDocument();
    expect(screen.getAllByText('/app/cause-list').length).toBeGreaterThanOrEqual(1);
  });

  it('toggles desktop sidebar collapse and opens/closes mobile navigation drawer via Escape and buttons', async () => {
    const user = userEvent.setup();
    renderPrototype();

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(useUiStore.getState().sidebarCollapsed).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(useUiStore.getState().sidebarCollapsed).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close navigation menu' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('computes Indian Financial Year pill accurately across the IST April 1 boundary', () => {
    expect(getIndianFinancialYearInfo(new Date('2026-03-31T18:29:59.999Z')).fyCode).toBe(
      'FY 2025-26',
    );
    expect(getIndianFinancialYearInfo(new Date('2026-03-31T18:30:00.000Z')).fyCode).toBe(
      'FY 2026-27',
    );
  });

  it('redirects /prototype to /login and hides banner when VITE_SHOW_PROTOTYPE_BANNER is false', async () => {
    vi.resetModules();
    vi.doMock('@/config/env', () => ({
      clientEnv: {
        ...clientEnv,
        VITE_SHOW_PROTOTYPE_BANNER: false,
      },
    }));

    const { AppRoutes: HiddenBannerRoutes } = await import('@/routes/AppRoutes');
    render(
      <MemoryRouter initialEntries={['/prototype']}>
        <HiddenBannerRoutes />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId('prototype-banner')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: /Sign in to Law Firm Workspace/i }),
    ).toBeInTheDocument();
  });
});
