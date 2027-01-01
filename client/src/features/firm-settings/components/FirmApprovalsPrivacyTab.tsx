import { format } from 'date-fns';
import { CalendarClock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type EffectiveApprovalFlagsDto,
  type FirmApprovalFlagsDto,
  type FirmSettingsDto,
  updateFirmApprovalFlags,
  updateFirmPrivacyFlags,
} from '@/features/firm-settings/firmSettingsApi';
import {
  APPROVAL_FLAG_METADATA,
  firmApprovalsFormSchema,
  firmPrivacyFormSchema,
} from '@/features/firm-settings/firmSettingsSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface FirmApprovalsPrivacyTabProps {
  settings: FirmSettingsDto;
  effectiveApprovalFlags?: EffectiveApprovalFlagsDto;
  onSettingsUpdated: (
    settings: FirmSettingsDto,
    message: string,
    effectiveFlags?: EffectiveApprovalFlagsDto,
  ) => void;
  onConflictStaleVersion: (err: ApiClientError) => void;
}

function formatIsoTimestamp(iso: string | null): string {
  if (!iso) return 'Never changed';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function FirmApprovalsPrivacyTab({
  settings,
  effectiveApprovalFlags,
  onSettingsUpdated,
  onConflictStaleVersion,
}: FirmApprovalsPrivacyTabProps) {
  const [approvalFlags, setApprovalFlags] = useState<FirmApprovalFlagsDto>(() => ({
    ...settings.approvalFlags,
  }));
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [approvalReason, setApprovalReason] = useState('');
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const [approvalSubmitError, setApprovalSubmitError] = useState<ApiClientError | null>(null);
  const [savingApprovals, setSavingApprovals] = useState(false);

  const [allowGroupFinanceSummary, setAllowGroupFinanceSummary] = useState(
    settings.privacyFlags.allowGroupFinanceSummary,
  );
  const [privacyReason, setPrivacyReason] = useState('');
  const [privacyErrors, setPrivacyErrors] = useState<Record<string, string>>({});
  const [privacySubmitError, setPrivacySubmitError] = useState<ApiClientError | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  const handleSaveApprovals = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApprovalErrors({});
    setApprovalSubmitError(null);

    const parsed = firmApprovalsFormSchema.safeParse({
      approvalFlags,
      effectiveFrom,
      reason: approvalReason,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || 'form';
        if (!next[key]) next[key] = issue.message;
      }
      setApprovalErrors(next);
      return;
    }

    setSavingApprovals(true);
    try {
      const payload = {
        expectedVersion: settings.version,
        approvalFlags: parsed.data.approvalFlags,
        reason: parsed.data.reason,
        ...(parsed.data.effectiveFrom ? { effectiveFrom: parsed.data.effectiveFrom } : {}),
      };
      const result = await updateFirmApprovalFlags(payload);
      setApprovalReason('');
      setEffectiveFrom('');
      onSettingsUpdated(
        result.settings,
        parsed.data.effectiveFrom
          ? `Approval policy saved effective ${parsed.data.effectiveFrom} (v${result.settings.version}).`
          : `Approval workflow toggles updated (v${result.settings.version}).`,
        result.effectiveApprovalFlags,
      );
    } catch (err: unknown) {
      const normalized = extractApiError(err);
      if (normalized.status === 409) {
        onConflictStaleVersion(normalized);
      } else {
        setApprovalSubmitError(normalized);
      }
    } finally {
      setSavingApprovals(false);
    }
  };

  const handleSavePrivacy = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPrivacyErrors({});
    setPrivacySubmitError(null);

    const parsed = firmPrivacyFormSchema.safeParse({
      allowGroupFinanceSummary,
      reason: privacyReason,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.') || 'form';
        if (!next[key]) next[key] = issue.message;
      }
      setPrivacyErrors(next);
      return;
    }

    setSavingPrivacy(true);
    try {
      const updated = await updateFirmPrivacyFlags({
        expectedVersion: settings.version,
        privacyFlags: { allowGroupFinanceSummary: parsed.data.allowGroupFinanceSummary },
        reason: parsed.data.reason,
      });
      setPrivacyReason('');
      onSettingsUpdated(
        updated,
        `Privacy setting updated (v${updated.version}).`,
        effectiveApprovalFlags,
      );
    } catch (err: unknown) {
      const normalized = extractApiError(err);
      if (normalized.status === 409) {
        onConflictStaleVersion(normalized);
      } else {
        setPrivacySubmitError(normalized);
      }
    } finally {
      setSavingPrivacy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Approval Workflow Controls (C22-05)</CardTitle>
          <CardDescription>
            Changes apply prospectively to new records only; historical approved/finalized records
            are never altered.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveApprovals} noValidate className="space-y-5">
            {approvalSubmitError ? (
              <div
                role="alert"
                className="rounded-md border border-brand-primary bg-surface px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">{approvalSubmitError.message}</p>
                {approvalSubmitError.requestId ? (
                  <p className="mt-1 font-mono text-xs text-muted-readable">
                    Request ID: {approvalSubmitError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3">
              {APPROVAL_FLAG_METADATA.map((meta) => {
                const checked = approvalFlags[meta.key];
                const scheduled = settings.scheduledApprovalChanges[meta.key];
                return (
                  <div
                    key={meta.key}
                    className="rounded-lg border border-border bg-surface p-4 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor={`approval-toggle-${meta.key}`}
                          className="text-sm font-semibold text-brand-primary"
                        >
                          {meta.label}
                        </label>
                        <Badge variant="outline">{meta.defaultBadge}</Badge>
                        {scheduled ? (
                          <Badge variant="shared" data-testid={`scheduled-badge-${meta.key}`}>
                            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              Scheduled: {scheduled.targetValue ? 'ON' : 'OFF'} effective{' '}
                              {scheduled.effectiveFrom}
                            </span>
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-readable">{meta.impactDescription}</p>
                    </div>
                    <label className="inline-flex shrink-0 items-center gap-2 text-sm font-medium text-brand-primary">
                      <input
                        id={`approval-toggle-${meta.key}`}
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setApprovalFlags((prev) => ({
                            ...prev,
                            [meta.key]: e.target.checked,
                          }))
                        }
                        className="h-4 w-4 rounded border-border accent-brand-primary"
                      />
                      <span>{checked ? 'Required (ON)' : 'Not Required (OFF)'}</span>
                    </label>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="approval-effective-from">
                  Prospective Effective Date (Optional, YYYY-MM-DD)
                </Label>
                <Input
                  id="approval-effective-from"
                  type="text"
                  placeholder="2027-02-01 (blank = immediate IST)"
                  className="font-mono"
                  value={effectiveFrom}
                  hasError={Boolean(approvalErrors.effectiveFrom)}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                />
                {approvalErrors.effectiveFrom ? (
                  <p role="alert" className="text-xs font-medium text-brand-primary">
                    {approvalErrors.effectiveFrom}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="approval-reason">Governance Reason (Required)</Label>
                <Input
                  id="approval-reason"
                  placeholder="Explain why these approval toggles are changing"
                  value={approvalReason}
                  hasError={Boolean(approvalErrors.reason)}
                  onChange={(e) => setApprovalReason(e.target.value)}
                />
                {approvalErrors.reason ? (
                  <p role="alert" className="text-xs font-medium text-brand-primary">
                    {approvalErrors.reason}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="accent" disabled={savingApprovals}>
                {savingApprovals ? 'Saving Approval Controls...' : 'Save Approval Controls'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Group Finance Summary Privacy (RC-06 / TEN-008)</CardTitle>
          <CardDescription>
            Controls whether platform Super Admin may see aggregated financial summary totals for
            this firm.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSavePrivacy} noValidate className="space-y-4">
            <div className="rounded-lg border border-accent bg-canvas p-4 text-xs text-brand-primary">
              <p className="flex items-start gap-2 font-medium">
                {allowGroupFinanceSummary ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  When OFF (default), Super Admin cannot view this firm&apos;s financial summary.
                  When ON, only aggregated financial summary metrics are visible — client, counsel,
                  project, and legal strategy records remain strictly private.
                </span>
              </p>
            </div>

            {privacySubmitError ? (
              <div
                role="alert"
                className="rounded-md border border-brand-primary bg-surface px-4 py-3 text-sm text-brand-primary"
              >
                <p className="font-semibold">{privacySubmitError.message}</p>
                {privacySubmitError.requestId ? (
                  <p className="mt-1 font-mono text-xs text-muted-readable">
                    Request ID: {privacySubmitError.requestId}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    htmlFor="privacy-group-summary-toggle"
                    className="text-sm font-semibold text-brand-primary"
                  >
                    Allow Group Finance Summary
                  </label>
                  <Badge variant="outline">Default OFF</Badge>
                </div>
                <p className="text-xs text-muted-readable">
                  Last updated: {formatIsoTimestamp(settings.allowGroupFinanceSummaryUpdatedAt)}
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-sm font-medium text-brand-primary">
                <input
                  id="privacy-group-summary-toggle"
                  type="checkbox"
                  checked={allowGroupFinanceSummary}
                  onChange={(e) => setAllowGroupFinanceSummary(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-brand-primary"
                />
                <span>{allowGroupFinanceSummary ? 'Opted In (ON)' : 'Private (OFF)'}</span>
              </label>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="privacy-reason">Privacy Change Reason (Required)</Label>
              <Input
                id="privacy-reason"
                placeholder="Explain why group summary visibility is being changed"
                value={privacyReason}
                hasError={Boolean(privacyErrors.reason)}
                onChange={(e) => setPrivacyReason(e.target.value)}
              />
              {privacyErrors.reason ? (
                <p role="alert" className="text-xs font-medium text-brand-primary">
                  {privacyErrors.reason}
                </p>
              ) : null}
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" disabled={savingPrivacy}>
                {savingPrivacy ? 'Saving Privacy Setting...' : 'Save Privacy Setting'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
