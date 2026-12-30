import { Scale } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Card } from '@/components/ui/card';
import { clientEnv } from '@/config/env';

export interface AuthLayoutProps {
  children: ReactNode;
  maxWidthClass?: string;
}

export function AuthLayout({ children, maxWidthClass = 'max-w-md' }: AuthLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-brand-primary">
      <a
        href="#auth-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-brand-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-surface focus:outline-2 focus:outline-accent"
      >
        Skip to main content
      </a>

      {clientEnv.VITE_SHOW_PROTOTYPE_BANNER ? (
        <div
          role="status"
          data-testid="prototype-banner"
          className="border-b border-accent bg-surface px-4 py-1.5 text-center text-xs font-medium text-brand-primary"
        >
          DEMO 1 · NON-PRODUCTION PROTOTYPE — VISUAL &amp; NAVIGATION REVIEW ONLY (NO REAL DATA OR
          SECURITY CLAIMS)
        </div>
      ) : null}

      <header className="border-b border-brand-secondary bg-brand-primary text-surface">
        <div className="mx-auto flex h-[60px] max-w-6xl items-center justify-between px-4 lg:px-6">
          <Link
            to="/login"
            className="flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-md border border-accent text-xs font-semibold text-surface">
              <Scale className="h-4 w-4 text-accent" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold tracking-tight text-surface">
              {clientEnv.VITE_APP_NAME}
            </span>
          </Link>
          <span className="hidden text-xs text-muted sm:inline">
            Secure Single-Firm Access · Asia/Kolkata
          </span>
        </div>
      </header>

      <main
        id="auth-main"
        className="flex flex-1 flex-col items-center justify-center px-4 py-10 lg:px-6"
      >
        <Card className={`w-full ${maxWidthClass}`}>{children}</Card>
      </main>

      <footer className="border-t border-border bg-surface px-4 py-3 text-center text-xs text-muted-readable">
        Separate login account per law firm · No cross-firm switcher · No browser-stored tokens
      </footer>
    </div>
  );
}
