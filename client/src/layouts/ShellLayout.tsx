import {
  Activity,
  Archive,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  CheckSquare,
  ClipboardList,
  CreditCard,
  FileText,
  FolderOpen,
  Gavel,
  Globe,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  Scale,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { clientEnv } from '@/config/env';
import {
  getIndianFinancialYearInfo,
  PANEL_DEFINITIONS,
  PANEL_ORDER,
  type PanelConfig,
  type PanelIconName,
  STATIC_FIRM_BADGE,
} from '@/config/panels';
import { logoutSession } from '@/features/auth/authApi';
import { type AuthActor, useAuthStore } from '@/store/authStore';
import { type PanelId, useUiStore } from '@/store/uiStore';

const ICON_MAP: Record<PanelIconName, LucideIcon> = {
  activity: Activity,
  archive: Archive,
  barChart: BarChart3,
  bookOpen: BookOpen,
  briefcase: Briefcase,
  building: Building2,
  checkSquare: CheckSquare,
  clipboardList: ClipboardList,
  creditCard: CreditCard,
  fileText: FileText,
  folderOpen: FolderOpen,
  gavel: Gavel,
  globe: Globe,
  layoutDashboard: LayoutDashboard,
  receipt: Receipt,
  scale: Scale,
  settings: Settings,
  shieldCheck: ShieldCheck,
  userCheck: UserCheck,
  users: Users,
  wallet: Wallet,
};

const IMPLEMENTED_PLATFORM_NAV_KEYS = new Set(['dashboard', 'firms']);
function resolveLiveFirmNavRoute(panelId: PanelId, navKey: string): string | undefined {
  if (navKey === 'dashboard') return '/firm';
  if (navKey === 'assignments' && panelId === 'firm-admin') return '/firm/assignments';
  if (navKey === 'settings' && panelId === 'firm-admin') return '/firm/settings';
  if (navKey === 'projects' && (panelId === 'user' || panelId === 'staff')) {
    return '/firm/assigned-projects';
  }
  if (navKey === 'users' && panelId === 'firm-admin') return '/firm/users';
  if (navKey === 'role-templates' && panelId === 'firm-admin') return '/firm/roles';
  if (navKey === 'profile') return '/firm/profile';
  return undefined;
}

interface SidebarContentProps {
  panel: PanelConfig;
  activeNavKey: string;
  collapsed: boolean;
  isAuthenticatedMode: boolean;
  footerTitle: string;
  footerSubtitle: string;
  onSelectNav: (key: string) => void;
  onToggleCollapse?: () => void;
  onCloseMobile?: () => void;
}

function SidebarContent({
  panel,
  activeNavKey,
  collapsed,
  isAuthenticatedMode,
  footerTitle,
  footerSubtitle,
  onSelectNav,
  onToggleCollapse,
  onCloseMobile,
}: SidebarContentProps) {
  return (
    <div className="flex h-full flex-col bg-brand-primary text-surface">
      <div className="flex h-[60px] items-center justify-between border-b border-brand-secondary px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-accent text-xs font-semibold text-surface">
            LF
          </span>
          {collapsed ? null : (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-surface">LexERP</p>
              <p className="truncate text-xs text-muted">{panel.shortLabel}</p>
            </div>
          )}
        </div>
        {onCloseMobile ? (
          <Button
            variant="nav"
            size="icon"
            aria-label="Close navigation menu"
            onClick={onCloseMobile}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
        {onToggleCollapse ? (
          <Button
            variant="nav"
            size="icon"
            className="hidden lg:inline-flex"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={onToggleCollapse}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        ) : null}
      </div>

      <nav aria-label={`${panel.label} navigation`} className="flex-1 overflow-y-auto px-2 py-3">
        <ul className="space-y-1">
          {panel.navItems.map((item) => {
            const Icon = ICON_MAP[item.icon];
            const isActive = item.key === activeNavKey;
            const itemClasses = [
              'flex w-full items-center gap-3 rounded-r-md border-l-[3px] px-3 py-2 text-left text-sm transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent',
              isActive
                ? 'border-accent bg-brand-secondary font-medium text-surface'
                : 'border-transparent text-surface/85 hover:bg-brand-secondary hover:text-surface',
              collapsed ? 'justify-center px-2' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const innerContent = (
              <>
                <Icon
                  className={`h-4 w-4 shrink-0 ${isActive ? 'text-accent' : 'text-muted'}`}
                  aria-hidden="true"
                />
                {collapsed ? null : (
                  <>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.shared ? (
                      <span className="rounded border border-accent px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-surface">
                        Shared
                      </span>
                    ) : null}
                  </>
                )}
              </>
            );

            if (isAuthenticatedMode && panel.isPlatform) {
              const isLive = IMPLEMENTED_PLATFORM_NAV_KEYS.has(item.key);
              if (isLive) {
                return (
                  <li key={item.key}>
                    <Link
                      to={item.route}
                      title={collapsed ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => onSelectNav(item.key)}
                      className={itemClasses}
                    >
                      {innerContent}
                    </Link>
                  </li>
                );
              }
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    disabled
                    title={`${item.label} (upcoming)`}
                    className={[
                      'flex w-full cursor-not-allowed items-center gap-3 rounded-r-md border-l-[3px] border-transparent px-3 py-2 text-left text-sm text-muted opacity-65',
                      collapsed ? 'justify-center px-2' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    {collapsed ? null : (
                      <>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <span className="text-[10px] tracking-wide uppercase">Soon</span>
                      </>
                    )}
                  </button>
                </li>
              );
            }

            if (isAuthenticatedMode && !panel.isPlatform) {
              const liveFirmRoute = resolveLiveFirmNavRoute(panel.id, item.key);
              if (liveFirmRoute) {
                return (
                  <li key={item.key}>
                    <Link
                      to={liveFirmRoute}
                      title={collapsed ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => onSelectNav(item.key)}
                      className={itemClasses}
                    >
                      {innerContent}
                    </Link>
                  </li>
                );
              }
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    disabled
                    title={`${item.label} (upcoming)`}
                    className={[
                      'flex w-full cursor-not-allowed items-center gap-3 rounded-r-md border-l-[3px] border-transparent px-3 py-2 text-left text-sm text-muted opacity-65',
                      collapsed ? 'justify-center px-2' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    {collapsed ? null : (
                      <>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <span className="text-[10px] tracking-wide uppercase">Soon</span>
                      </>
                    )}
                  </button>
                </li>
              );
            }

            return (
              <li key={item.key}>
                <button
                  type="button"
                  title={collapsed ? item.label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelectNav(item.key)}
                  className={itemClasses}
                >
                  {innerContent}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {collapsed ? null : (
        <div className="border-t border-brand-secondary px-4 py-3 text-xs text-muted">
          <p className="truncate font-medium text-surface/90">{footerTitle}</p>
          <p className="truncate">{footerSubtitle}</p>
        </div>
      )}
    </div>
  );
}

function resolveAuthenticatedPanelId(actor: AuthActor | null): PanelId {
  if (!actor) return 'firm-admin';
  if (actor.actorType === 'platformAdmin') return 'super-admin';
  if (actor.userType === 'firmAdmin') return 'firm-admin';
  if (actor.userType === 'staff') return 'staff';
  return 'user';
}

export interface ShellLayoutProps {
  mode?: 'authenticated' | 'prototype';
  activeNavKeyOverride?: string;
  children?: ReactNode;
}

export function ShellLayout({
  mode = 'prototype',
  activeNavKeyOverride,
  children,
}: ShellLayoutProps) {
  const navigate = useNavigate();
  const isAuthenticatedMode = mode === 'authenticated';

  const authActor = useAuthStore((state) => state.actor);
  const clearSession = useAuthStore((state) => state.clearSession);

  const uiActivePanel = useUiStore((state) => state.activePanel);
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);
  const mobileDrawerOpen = useUiStore((state) => state.mobileDrawerOpen);
  const activeNavKey = useUiStore((state) => state.activeNavKey);
  const setActivePanel = useUiStore((state) => state.setActivePanel);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const setMobileDrawerOpen = useUiStore((state) => state.setMobileDrawerOpen);
  const setActiveNavKey = useUiStore((state) => state.setActiveNavKey);

  const [signingOut, setSigningOut] = useState(false);

  const activePanel = isAuthenticatedMode ? resolveAuthenticatedPanelId(authActor) : uiActivePanel;
  const panel = PANEL_DEFINITIONS[activePanel];
  const effectiveNavKey = activeNavKeyOverride ?? activeNavKey;
  const activeNavItem =
    panel.navItems.find((item) => item.key === effectiveNavKey) ?? panel.navItems[0]!;
  const fyInfo = getIndianFinancialYearInfo();

  const scopeBadgeText =
    isAuthenticatedMode && authActor
      ? authActor.actorType === 'platformAdmin'
        ? 'GLOBAL PLATFORM SCOPE'
        : `${authActor.firmCode} · ${authActor.firmDisplayName}`
      : panel.scopeBadge;

  const footerTitle =
    isAuthenticatedMode && authActor
      ? authActor.actorType === 'platformAdmin'
        ? authActor.adminName
        : authActor.firmCode
      : panel.isPlatform
        ? 'Platform Governance'
        : STATIC_FIRM_BADGE.firmCode;

  const footerSubtitle =
    isAuthenticatedMode && authActor
      ? authActor.actorType === 'platformAdmin'
        ? 'Super Admin Session'
        : authActor.fullName
      : 'DEMO 1 · Mock Navigation';

  const handleSignOut = async () => {
    if (!authActor) return;
    setSigningOut(true);
    const targetLogin = authActor.actorType === 'platformAdmin' ? '/platform/login' : '/login';
    try {
      await logoutSession(authActor.actorType);
    } catch {
      // Clear client session state even if network/session is already gone
    } finally {
      clearSession('logout');
      setSigningOut(false);
      navigate(targetLogin, { replace: true });
    }
  };

  useEffect(() => {
    if (!mobileDrawerOpen) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileDrawerOpen, setMobileDrawerOpen]);

  return (
    <div className="min-h-screen bg-canvas text-brand-primary">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-brand-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-surface focus:outline-2 focus:outline-accent"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen">
        {/* Desktop Persistent Sidebar */}
        <aside
          className={`hidden shrink-0 border-r border-brand-secondary transition-[width] duration-150 lg:block ${
            sidebarCollapsed ? 'w-[72px]' : 'w-64'
          }`}
        >
          <SidebarContent
            panel={panel}
            activeNavKey={activeNavItem.key}
            collapsed={sidebarCollapsed}
            isAuthenticatedMode={isAuthenticatedMode}
            footerTitle={footerTitle}
            footerSubtitle={footerSubtitle}
            onSelectNav={setActiveNavKey}
            onToggleCollapse={toggleSidebar}
          />
        </aside>

        {/* Mobile / Tablet Off-Canvas Drawer */}
        {mobileDrawerOpen ? (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-brand-primary/40"
              aria-hidden="true"
              onClick={() => setMobileDrawerOpen(false)}
            />
            <aside className="relative z-10 h-full w-64 max-w-[85vw]">
              <SidebarContent
                panel={panel}
                activeNavKey={activeNavItem.key}
                collapsed={false}
                isAuthenticatedMode={isAuthenticatedMode}
                footerTitle={footerTitle}
                footerSubtitle={footerSubtitle}
                onSelectNav={setActiveNavKey}
                onCloseMobile={() => setMobileDrawerOpen(false)}
              />
            </aside>
          </div>
        ) : null}

        {/* Main Workspace Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {clientEnv.VITE_SHOW_PROTOTYPE_BANNER ? (
            <div
              role="status"
              data-testid="prototype-banner"
              className="border-b border-accent bg-surface px-4 py-1.5 text-center text-xs font-medium text-brand-primary"
            >
              DEMO 1 · NON-PRODUCTION PROTOTYPE — VISUAL &amp; NAVIGATION REVIEW ONLY (NO REAL DATA
              OR SECURITY CLAIMS)
            </div>
          ) : null}

          <header className="flex h-[60px] items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label="Open navigation menu"
                onClick={() => setMobileDrawerOpen(true)}
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </Button>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-brand-primary">
                  {clientEnv.VITE_APP_NAME}
                </p>
                <p className="truncate text-xs text-muted-readable">
                  {panel.label} / {activeNavItem.label}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {/* Static Firm Identity Badge (RC-08 — strictly NO multi-firm dropdown switcher) */}
              <Badge
                variant={panel.isPlatform ? 'navy' : 'default'}
                data-testid={panel.isPlatform ? 'platform-scope-badge' : 'static-firm-badge'}
                title={
                  panel.isPlatform
                    ? 'Super Admin operates at global platform scope without a firmId'
                    : 'Static firm identity badge (no multi-firm switcher per RC-08)'
                }
                className="hidden sm:inline-flex"
              >
                {panel.isPlatform ? (
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Building2 className="h-3.5 w-3.5 text-muted-readable" aria-hidden="true" />
                )}
                <span>{scopeBadgeText}</span>
              </Badge>

              <Badge
                variant="outline"
                data-testid="fy-badge"
                title={`Indian Financial Year (${fyInfo.rangeLabel}, Asia/Kolkata)`}
                className="hidden md:inline-flex tabular-nums"
              >
                {fyInfo.pillText}
              </Badge>

              <Button
                variant="ghost"
                size="icon"
                aria-label="In-app notifications (3 unread mock items)"
                title="In-app notifications only (OOS-07)"
              >
                <Bell className="h-4 w-4 text-muted-readable" aria-hidden="true" />
              </Button>

              {isAuthenticatedMode && authActor ? (
                <Button variant="secondary" size="sm" disabled={signingOut} onClick={handleSignOut}>
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
                </Button>
              ) : null}
            </div>
          </header>

          <main id="main-content" className="flex-1 bg-canvas px-4 py-6 lg:px-6">
            <div className="mx-auto max-w-7xl space-y-6">
              {children ? (
                children
              ) : (
                <>
                  {isAuthenticatedMode ? null : (
                    <section
                      aria-label="DEMO 1 panel preview selector"
                      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-xs font-semibold tracking-wide text-muted-readable uppercase">
                          DEMO 1 Panel Preview
                        </p>
                        <p className="text-xs text-muted-readable">
                          Inspect all 4 panel layouts with mock data (no auth, no firm switcher).
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {PANEL_ORDER.map((panelId) => {
                          const option = PANEL_DEFINITIONS[panelId];
                          const isActive = panelId === activePanel;
                          return (
                            <Button
                              key={panelId}
                              size="sm"
                              variant={isActive ? 'accent' : 'secondary'}
                              aria-pressed={isActive}
                              onClick={() => setActivePanel(panelId)}
                            >
                              {option.shortLabel}
                            </Button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Active Panel / Route Heading */}
                  <section className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
                          {panel.label} — {activeNavItem.label}
                        </h1>
                        {activeNavItem.shared ? (
                          <Badge variant="shared">GLOBAL / SHARED</Badge>
                        ) : null}
                        <Badge variant="outline">MOCK DATA</Badge>
                      </div>
                      <p className="mt-1 max-w-3xl text-sm text-muted-readable">
                        {activeNavItem.key === 'dashboard'
                          ? panel.scopeDescription
                          : activeNavItem.description}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isAuthenticatedMode && panel.isPlatform ? (
                        <Button asChild variant="accent" size="sm">
                          <Link to="/platform/firms">Open Firm Registry</Link>
                        </Button>
                      ) : null}
                      {isAuthenticatedMode &&
                      !panel.isPlatform &&
                      activeNavItem.key === 'dashboard' ? (
                        <>
                          {authActor?.actorType === 'firmUser' &&
                          authActor.userType === 'firmAdmin' ? (
                            <>
                              <Button asChild variant="accent" size="sm">
                                <Link to="/firm/users">Open Users &amp; Staff</Link>
                              </Button>
                              <Button asChild variant="secondary" size="sm">
                                <Link to="/firm/assignments">Manage Assignments</Link>
                              </Button>
                              <Button asChild variant="secondary" size="sm">
                                <Link to="/firm/roles">Role Templates</Link>
                              </Button>
                              <Button asChild variant="secondary" size="sm">
                                <Link to="/firm/settings">Configure Firm Settings</Link>
                              </Button>
                            </>
                          ) : (
                            <Button asChild variant="accent" size="sm">
                              <Link to="/firm/assigned-projects">View Assigned Projects</Link>
                            </Button>
                          )}
                          <Button asChild variant="secondary" size="sm">
                            <Link to="/firm/profile">My Profile</Link>
                          </Button>
                        </>
                      ) : null}
                      <p className="font-mono text-xs text-muted-readable">{activeNavItem.route}</p>
                    </div>
                  </section>

                  {panel.privacyNotice && activeNavItem.key === 'dashboard' ? (
                    <div className="rounded-lg border border-border bg-surface px-4 py-3 text-xs text-muted-readable">
                      <span className="font-semibold text-brand-primary">Privacy Guard: </span>
                      {panel.privacyNotice}
                    </div>
                  ) : null}

                  {activeNavItem.key === 'dashboard' ? (
                    <section
                      aria-label={`${panel.label} KPIs`}
                      data-testid="kpi-grid"
                      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                    >
                      {panel.kpis.map((kpi) => (
                        <article
                          key={kpi.key}
                          data-testid="kpi-card"
                          className="rounded-lg border border-border bg-surface p-4"
                        >
                          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                            {kpi.label}
                          </p>
                          <p
                            className={`mt-2 text-xl font-semibold text-brand-primary tabular-nums ${
                              kpi.numeric ? 'text-right' : 'text-left'
                            }`}
                          >
                            {kpi.value}
                          </p>
                          <p className="mt-1 text-xs text-muted-readable">{kpi.hint}</p>
                        </article>
                      ))}
                    </section>
                  ) : (
                    <section className="rounded-lg border border-border bg-surface p-6">
                      <p className="text-sm font-semibold text-brand-primary">
                        Planned Route: <span className="font-mono">{activeNavItem.route}</span>
                      </p>
                      <p className="mt-2 text-sm text-muted-readable">
                        Mock navigation preview only. Interactive forms, RBAC checks, and API wiring
                        for {activeNavItem.label} arrive in upcoming implementation phases.
                      </p>
                    </section>
                  )}
                </>
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
