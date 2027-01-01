import { AlertCircle, CheckCircle2, Lock, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FirmApprovalsPrivacyTab } from '@/features/firm-settings/components/FirmApprovalsPrivacyTab';
import { FirmNumberingTab } from '@/features/firm-settings/components/FirmNumberingTab';
import { FirmProfileSettingsTab } from '@/features/firm-settings/components/FirmProfileSettingsTab';
import { FirmSettingsAuditTab } from '@/features/firm-settings/components/FirmSettingsAuditTab';
import {
  type EffectiveApprovalFlagsDto,
  type FirmSettingsDto,
  getFirmSettings,
} from '@/features/firm-settings/firmSettingsApi';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

type SettingsTabId = 'profile' | 'numbering' | 'approvals' | 'audit';

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTabId; label: string }> = [
  { id: 'profile', label: 'Profile, Tax & Bank' },
  { id: 'numbering', label: 'Numbering & Prefixes' },
  { id: 'approvals', label: 'Approvals & Privacy' },
  { id: 'audit', label: 'Audit Trail' },
];

export function FirmSettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('profile');
  const [settings, setSettings] = useState<FirmSettingsDto | null>(null);
  const [effectiveApprovalFlags, setEffectiveApprovalFlags] = useState<
    EffectiveApprovalFlagsDto | undefined
  >(undefined);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedTick, setLoadedTick] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<ApiClientError | null>(null);
  const [staleConflict, setStaleConflict] = useState<ApiClientError | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const loading = loadedTick !== reloadTick;

  useEffect(() => {
    let cancelled = false;
    getFirmSettings()
      .then((res) => {
        if (cancelled) return;
        setSettings(res.settings);
        setEffectiveApprovalFlags(res.effectiveApprovalFlags);
        setLoadError(null);
        setStaleConflict(null);
        setLoadedTick(reloadTick);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(extractApiError(err));
        setSettings(null);
        setLoadedTick(reloadTick);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const handleSettingsUpdated = (
    updated: FirmSettingsDto,
    message: string,
    effectiveFlags?: EffectiveApprovalFlagsDto,
  ) => {
    setSettings(updated);
    if (effectiveFlags) {
      setEffectiveApprovalFlags(effectiveFlags);
    }
    setStaleConflict(null);
    setSuccessNotice(message);
  };

  const handleConflict = (err: ApiClientError) => {
    setSuccessNotice(null);
    setStaleConflict(err);
  };

  const handleReloadLatest = () => {
    setStaleConflict(null);
    setReloadTick((t) => t + 1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Firm Settings
          </h1>
          <p className="mt-1 text-sm text-muted-readable">
            Manage firm profile, tax and single bank details, FY numbering prefixes, approval
            workflow controls, privacy opt-in, and governance audit history.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={handleReloadLatest}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reload Settings</span>
        </Button>
      </div>

      {successNotice ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <p className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-brand-primary" aria-hidden="true" />
            <span>{successNotice}</span>
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => setSuccessNotice(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      {staleConflict ? (
        <div
          role="alert"
          aria-live="assertive"
          className="flex flex-col gap-3 rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-semibold">
              Another user updated firm settings ({staleConflict.code}). Please reload the latest
              version before retrying.
            </p>
            {staleConflict.requestId ? (
              <p className="mt-1 font-mono text-xs text-muted-readable">
                Request ID: {staleConflict.requestId}
              </p>
            ) : null}
          </div>
          <Button type="button" variant="accent" size="sm" onClick={handleReloadLatest}>
            Reload Latest Settings
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-4" aria-label="Loading firm settings">
          <div className="h-12 animate-pulse rounded-lg bg-surface" />
          <div className="h-64 animate-pulse rounded-lg bg-surface" />
        </div>
      ) : loadError ? (
        loadError.status === 403 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Lock className="h-8 w-8 text-muted-readable" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-brand-primary">Permission Denied</h2>
              <p className="max-w-md text-sm text-muted-readable">
                Firm administrator access is required to view and manage firm settings.
              </p>
              {loadError.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {loadError.requestId}
                </p>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <AlertCircle className="h-8 w-8 text-brand-primary" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-brand-primary">
                Unable to load firm settings
              </h2>
              <p className="max-w-md text-sm text-muted-readable">{loadError.message}</p>
              {loadError.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {loadError.requestId}
                </p>
              ) : null}
              <Button type="button" variant="accent" size="sm" onClick={handleReloadLatest}>
                Retry
              </Button>
            </CardContent>
          </Card>
        )
      ) : settings ? (
        <>
          <div
            role="tablist"
            aria-label="Firm settings sections"
            className="flex flex-wrap gap-2 border-b border-border pb-3"
          >
            {SETTINGS_TABS.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={isSelected}
                  aria-controls={`tabpanel-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={[
                    'rounded-md border px-4 py-2 text-sm font-medium transition-colors',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    isSelected
                      ? 'border-brand-primary bg-brand-primary text-surface'
                      : 'border-border bg-surface text-brand-primary hover:bg-canvas',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div id={`tabpanel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
            {activeTab === 'profile' ? (
              <FirmProfileSettingsTab
                key={`profile-${settings.version}-${settings.updatedAt}`}
                settings={settings}
                onSettingsUpdated={handleSettingsUpdated}
                onConflictStaleVersion={handleConflict}
              />
            ) : activeTab === 'numbering' ? (
              <FirmNumberingTab
                key={`numbering-${settings.version}-${settings.updatedAt}`}
                settings={settings}
                onSettingsUpdated={handleSettingsUpdated}
                onConflictStaleVersion={handleConflict}
              />
            ) : activeTab === 'approvals' ? (
              <FirmApprovalsPrivacyTab
                key={`approvals-${settings.version}-${settings.updatedAt}`}
                settings={settings}
                effectiveApprovalFlags={effectiveApprovalFlags}
                onSettingsUpdated={handleSettingsUpdated}
                onConflictStaleVersion={handleConflict}
              />
            ) : (
              <FirmSettingsAuditTab refreshSignal={settings.version} />
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
