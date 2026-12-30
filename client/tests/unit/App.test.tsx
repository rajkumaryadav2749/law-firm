import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/App';
import { clientEnv } from '@/config/env';

describe('App', () => {
  afterEach(() => {
    vi.doUnmock('@/config/env');
    vi.resetModules();
  });

  it('renders the configured app heading and prototype banner pill', () => {
    render(<App />);

    expect(
      screen.getByRole('heading', { level: 1, name: clientEnv.VITE_APP_NAME }),
    ).toBeInTheDocument();
    expect(screen.getByText('SCAFFOLDING · NON-PRODUCTION')).toBeInTheDocument();
  });

  it('hides the prototype banner pill when VITE_SHOW_PROTOTYPE_BANNER is false', async () => {
    vi.resetModules();
    vi.doMock('@/config/env', () => ({
      clientEnv: {
        ...clientEnv,
        VITE_SHOW_PROTOTYPE_BANNER: false,
      },
    }));

    const { App: HiddenBannerApp } = await import('@/App');
    render(<HiddenBannerApp />);

    expect(
      screen.getByRole('heading', { level: 1, name: clientEnv.VITE_APP_NAME }),
    ).toBeInTheDocument();
    expect(screen.queryByText('SCAFFOLDING · NON-PRODUCTION')).not.toBeInTheDocument();
  });
});
