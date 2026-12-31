import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import { AlertCircle, ArrowLeft, CheckCircle2, FileText, Lock, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useParams } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  type FirmLifecycleAction,
  FirmLifecycleDialog,
} from '@/features/platform-firms/components/FirmLifecycleDialog';
import { FirmStatusBadge } from '@/features/platform-firms/components/FirmStatusBadge';
import {
  type FirmAuditEventDto,
  getPlatformFirm,
  listPlatformFirmAuditEvents,
  type PaginatedMeta,
  type PlatformFirmDto,
  updatePlatformFirm,
  type UpdatePlatformFirmPayload,
} from '@/features/platform-firms/platformFirmsApi';
import {
  type EditFirmFormInput,
  editFirmFormSchema,
  type EditFirmFormValues,
} from '@/features/platform-firms/platformFirmSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

const AUDIT_PAGE_LIMIT = 10;
const FORBIDDEN_TRACKING_KEYS = new Set(['ip', 'ipaddress', 'useragent', 'deviceid']);

function formatTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm:ss');
}

function stringifyChangeValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '[updated]';
}

function getSafeChangedFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string[] {
  const keys = new Set<string>();
  if (before) {
    for (const k of Object.keys(before)) {
      if (!FORBIDDEN_TRACKING_KEYS.has(k.toLowerCase())) keys.add(k);
    }
  }
  if (after) {
    for (const k of Object.keys(after)) {
      if (!FORBIDDEN_TRACKING_KEYS.has(k.toLowerCase())) keys.add(k);
    }
  }

  const changed: string[] = [];
  for (const key of keys) {
    if (key === 'id') continue;
    const prevVal = before?.[key];
    const nextVal = after?.[key];
    if (before === null && after !== null) {
      changed.push(`${key}: ${stringifyChangeValue(nextVal)}`);
    } else if (prevVal !== nextVal) {
      changed.push(`${key}: ${stringifyChangeValue(prevVal)} → ${stringifyChangeValue(nextVal)}`);
    }
  }
  return changed;
}

export function PlatformFirmDetailPage() {
  const { firmId = '' } = useParams<{ firmId: string }>();

  const [firm, setFirm] = useState<PlatformFirmDto | null>(null);
  const [loadedFirmKey, setLoadedFirmKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [saveError, setSaveError] = useState<ApiClientError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lifecycleAction, setLifecycleAction] = useState<FirmLifecycleAction | null>(null);

  const [auditEvents, setAuditEvents] = useState<FirmAuditEventDto[]>([]);
  const [auditMeta, setAuditMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: AUDIT_PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [auditPage, setAuditPage] = useState(1);
  const [loadedAuditKey, setLoadedAuditKey] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<ApiClientError | null>(null);
  const [auditReloadTick, setAuditReloadTick] = useState(0);

  const firmRequestKey = `${firmId}|${reloadTick}`;
  const loading = loadedFirmKey !== firmRequestKey;

  const auditRequestKey = `${firmId}|${auditPage}|${auditReloadTick}`;
  const auditLoading = loadedAuditKey !== auditRequestKey;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EditFirmFormInput, unknown, EditFirmFormValues>({
    resolver: zodResolver(editFirmFormSchema),
    defaultValues: {
      firmCode: '',
      shortCode: '',
      legalName: '',
      displayName: '',
    },
  });

  useEffect(() => {
    let cancelled = false;

    getPlatformFirm(firmId)
      .then((data) => {
        if (cancelled) return;
        setFirm(data);
        setError(null);
        reset({
          firmCode: data.firmCode,
          shortCode: data.shortCode,
          legalName: data.legalName,
          displayName: data.displayName,
        });
        setLoadedFirmKey(firmRequestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setFirm(null);
        setLoadedFirmKey(firmRequestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [firmRequestKey, firmId, reset]);

  useEffect(() => {
    let cancelled = false;

    listPlatformFirmAuditEvents(firmId, {
      page: auditPage,
      limit: AUDIT_PAGE_LIMIT,
    })
      .then((response) => {
        if (cancelled) return;
        setAuditEvents(response.items);
        setAuditMeta(response.meta);
        setAuditError(null);
        setLoadedAuditKey(auditRequestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setAuditError(extractApiError(err));
        setAuditEvents([]);
        setLoadedAuditKey(auditRequestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [auditRequestKey, firmId, auditPage]);

  const handleSaveMetadata = async (values: EditFirmFormValues) => {
    if (!firm || firm.status === 'archived') return;
    setSaveError(null);
    setNotice(null);

    const payload: UpdatePlatformFirmPayload = {
      legalName: values.legalName,
      displayName: values.displayName,
    };

    if (firm.status === 'pending') {
      if (values.firmCode !== firm.firmCode) {
        payload.firmCode = values.firmCode;
      }
      if (values.shortCode !== firm.shortCode) {
        payload.shortCode = values.shortCode;
      }
    }

    try {
      const updated = await updatePlatformFirm(firm.id, payload);
      setFirm(updated);
      reset({
        firmCode: updated.firmCode,
        shortCode: updated.shortCode,
        legalName: updated.legalName,
        displayName: updated.displayName,
      });
      setNotice(`Saved metadata updates for ${updated.firmCode}.`);
      setAuditPage(1);
      setAuditReloadTick((tick) => tick + 1);
    } catch (err) {
      setSaveError(extractApiError(err));
    }
  };

  const handleLifecycleCompleted = (updated: PlatformFirmDto, action: FirmLifecycleAction) => {
    setLifecycleAction(null);
    setSaveError(null);
    setFirm(updated);
    reset({
      firmCode: updated.firmCode,
      shortCode: updated.shortCode,
      legalName: updated.legalName,
      displayName: updated.displayName,
    });
    const labels: Record<FirmLifecycleAction, string> = {
      activate: 'activated',
      suspend: 'suspended (active firm sessions revoked)',
      reactivate: 'reactivated',
      archive: 'archived permanently (active firm sessions revoked)',
    };
    setNotice(`Firm ${updated.firmCode} ${labels[action]}.`);
    setAuditPage(1);
    setAuditReloadTick((tick) => tick + 1);
  };

  const backLink = (
    <Link
      to="/platform/firms"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      <span>Back to Firm Registry</span>
    </Link>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="firm-detail-loading"
          className="space-y-4 rounded-lg border border-border bg-surface p-6"
        >
          <div className="h-7 w-64 animate-pulse rounded bg-border" />
          <div className="h-4 w-96 max-w-full animate-pulse rounded bg-border" />
          <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded bg-border" />
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (error?.status === 403) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="firm-detail-permission-denied"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            Your account does not hold the <code>manageFirms</code> permission required to inspect
            or update this firm.
          </p>
          {error.requestId ? (
            <p className="mt-3 font-mono text-xs text-muted-readable">
              Request ID: {error.requestId}
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  if (error?.status === 404) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          data-testid="firm-detail-not-found"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <AlertCircle className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h1 className="mt-3 text-lg font-semibold text-brand-primary">Firm Not Found (404)</h1>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            No registered firm exists for the requested identifier.
          </p>
          <div className="mt-4">
            <Button asChild variant="secondary">
              <Link to="/platform/firms">Return to Firm Registry</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (error || !firm) {
    return (
      <div className="space-y-6">
        {backLink}
        <section
          role="alert"
          data-testid="firm-detail-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-brand-primary">
                Unable to load firm details
              </h1>
              <p className="text-sm text-muted-readable">
                {error?.message ?? 'Unexpected error loading firm.'}
              </p>
              {error?.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {error.requestId}
                </p>
              ) : null}
            </div>
            <Button variant="secondary" onClick={() => setReloadTick((tick) => tick + 1)}>
              Retry
            </Button>
          </div>
        </section>
      </div>
    );
  }

  const codesLocked = firm.status !== 'pending';
  const isArchived = firm.status === 'archived';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {backLink}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setReloadTick((tick) => tick + 1);
            setAuditReloadTick((tick) => tick + 1);
          }}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="firm-detail-notice"
          className="flex items-start justify-between gap-3 rounded-lg border border-accent bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
                {firm.displayName}
              </h1>
              <FirmStatusBadge status={firm.status} />
            </div>
            <p className="text-sm text-muted-readable">{firm.legalName}</p>
            <p className="font-mono text-xs text-muted-readable">
              {firm.firmCode} · Short Code: {firm.shortCode}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {firm.status === 'pending' ? (
              <>
                <Button variant="primary" onClick={() => setLifecycleAction('activate')}>
                  Activate
                </Button>
                <Button variant="secondary" onClick={() => setLifecycleAction('archive')}>
                  Archive
                </Button>
              </>
            ) : null}
            {firm.status === 'active' ? (
              <>
                <Button variant="accent" onClick={() => setLifecycleAction('suspend')}>
                  Suspend
                </Button>
                <Button variant="secondary" onClick={() => setLifecycleAction('archive')}>
                  Archive
                </Button>
              </>
            ) : null}
            {firm.status === 'suspended' ? (
              <>
                <Button variant="primary" onClick={() => setLifecycleAction('reactivate')}>
                  Reactivate
                </Button>
                <Button variant="secondary" onClick={() => setLifecycleAction('archive')}>
                  Archive
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {isArchived ? (
          <div
            data-testid="archived-readonly-notice"
            className="mt-4 flex items-start gap-2.5 rounded-md border border-border bg-canvas px-4 py-3 text-xs text-brand-primary"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-readable" aria-hidden="true" />
            <p>
              This firm is permanently <strong>archived</strong> and read-only. Active user sessions
              are revoked, private records remain preserved without deletion, and no lifecycle
              transitions or metadata edits are permitted.
            </p>
          </div>
        ) : null}

        <dl className="mt-5 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Onboarded At
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(firm.onboardedAt)}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Archived At
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(firm.archivedAt)}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Created At
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(firm.createdAt)}
            </dd>
          </div>
          <div className="rounded-md border border-border bg-canvas/50 p-3">
            <dt className="text-xs font-medium tracking-wide text-muted-readable uppercase">
              Last Updated
            </dt>
            <dd className="mt-1 font-medium text-brand-primary tabular-nums">
              {formatTimestamp(firm.updatedAt)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="border-b border-border pb-4">
          <h2 className="text-lg font-semibold text-brand-primary">
            Firm Profile &amp; Onboarding Metadata
          </h2>
          <p className="mt-1 text-xs text-muted-readable">
            Update legal and display names. Firm Code and Short Code are editable only while status
            is pending and lock permanently upon activation.
          </p>
        </div>

        <form onSubmit={handleSubmit(handleSaveMetadata)} noValidate className="mt-5 space-y-4">
          {saveError ? (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="firm-edit-error"
              className="flex flex-col gap-3 rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <p className="font-semibold">
                  {saveError.status === 409 ? 'Conflict — Stale or Immutable Value' : 'Save Failed'}
                </p>
                <p className="text-xs text-muted-readable">{saveError.message}</p>
                {saveError.requestId ? (
                  <p className="font-mono text-xs text-muted-readable">
                    Request ID: {saveError.requestId}
                  </p>
                ) : null}
              </div>
              {saveError.status === 409 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSaveError(null);
                    setReloadTick((tick) => tick + 1);
                  }}
                >
                  Reload Latest
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="edit-firmCode">Firm Code</Label>
                {codesLocked ? (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-readable">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Immutable after activation
                  </span>
                ) : null}
              </div>
              <Input
                id="edit-firmCode"
                readOnly={codesLocked}
                disabled={codesLocked || isArchived}
                hasError={Boolean(errors.firmCode)}
                aria-describedby="edit-firmCode-help"
                {...register('firmCode')}
              />
              <p id="edit-firmCode-help" className="text-xs text-muted-readable">
                {codesLocked
                  ? 'Immutable after activation.'
                  : 'Editable while pending (2–20 chars, auto-uppercased).'}
              </p>
              {errors.firmCode ? (
                <p className="text-xs font-medium text-brand-primary">{errors.firmCode.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="edit-shortCode">Short Code</Label>
                {codesLocked ? (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-readable">
                    <Lock className="h-3 w-3" aria-hidden="true" />
                    Immutable after activation
                  </span>
                ) : null}
              </div>
              <Input
                id="edit-shortCode"
                readOnly={codesLocked}
                disabled={codesLocked || isArchived}
                hasError={Boolean(errors.shortCode)}
                aria-describedby="edit-shortCode-help"
                {...register('shortCode')}
              />
              <p id="edit-shortCode-help" className="text-xs text-muted-readable">
                {codesLocked
                  ? 'Immutable after activation.'
                  : 'Editable while pending (2–12 chars, auto-uppercased).'}
              </p>
              {errors.shortCode ? (
                <p className="text-xs font-medium text-brand-primary">{errors.shortCode.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-legalName">Legal Name</Label>
              <Input
                id="edit-legalName"
                disabled={isArchived}
                hasError={Boolean(errors.legalName)}
                {...register('legalName')}
              />
              {errors.legalName ? (
                <p className="text-xs font-medium text-brand-primary">{errors.legalName.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-displayName">Display Name</Label>
              <Input
                id="edit-displayName"
                disabled={isArchived}
                hasError={Boolean(errors.displayName)}
                {...register('displayName')}
              />
              {errors.displayName ? (
                <p className="text-xs font-medium text-brand-primary">
                  {errors.displayName.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex justify-end border-t border-border pt-4">
            <Button type="submit" variant="primary" disabled={isArchived || isSubmitting}>
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-lg border border-border bg-surface">
        <div className="flex flex-col gap-2 border-b border-border px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-brand-primary">Governance Audit History</h2>
            <p className="mt-0.5 text-xs text-muted-readable">
              Append-only platform governance events (<code>firmId: null</code>). Private firm
              records and IP/device data are excluded.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={auditLoading}
            onClick={() => setAuditReloadTick((tick) => tick + 1)}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh Audit</span>
          </Button>
        </div>

        {auditError ? (
          <div
            role="alert"
            data-testid="audit-error-state"
            className="flex flex-col gap-3 px-6 py-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1">
              <p className="text-sm font-semibold text-brand-primary">
                Unable to load governance audit history
              </p>
              <p className="text-xs text-muted-readable">{auditError.message}</p>
              {auditError.requestId ? (
                <p className="font-mono text-xs text-muted-readable">
                  Request ID: {auditError.requestId}
                </p>
              ) : null}
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAuditReloadTick((tick) => tick + 1)}
            >
              Retry
            </Button>
          </div>
        ) : auditLoading ? (
          <div data-testid="audit-loading-skeleton" className="divide-y divide-border p-6">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="flex items-center gap-4 py-3">
                <div className="h-4 w-32 animate-pulse rounded bg-border" />
                <div className="h-4 w-36 animate-pulse rounded bg-border" />
                <div className="h-4 flex-1 animate-pulse rounded bg-border" />
              </div>
            ))}
          </div>
        ) : auditEvents.length === 0 ? (
          <div data-testid="audit-empty-state" className="px-6 py-10 text-center">
            <FileText className="mx-auto h-7 w-7 text-muted-readable" aria-hidden="true" />
            <p className="mt-2 text-sm text-muted-readable">
              No governance audit events recorded yet.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead className="bg-brand-primary text-xs tracking-wide text-surface uppercase">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Timestamp
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Action
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Actor
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Summary
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Changed Fields
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditEvents.map((ev) => {
                    const changed = getSafeChangedFields(ev.before, ev.after);
                    return (
                      <tr key={ev.id} className="align-top hover:bg-canvas/60">
                        <td className="px-4 py-3 text-xs text-muted-readable tabular-nums">
                          {formatTimestamp(ev.createdAt)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-medium text-brand-primary">
                          {ev.action}
                        </td>
                        <td className="px-4 py-3 text-xs text-brand-primary">
                          <span className="font-medium">{ev.actorRole}</span>
                          <span className="block font-mono text-[11px] text-muted-readable">
                            {ev.actorType}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-brand-primary">{ev.summary}</td>
                        <td className="px-4 py-3">
                          {changed.length === 0 ? (
                            <span className="text-xs text-muted-readable">—</span>
                          ) : (
                            <ul className="space-y-0.5 text-xs text-muted-readable">
                              {changed.slice(0, 6).map((entry) => (
                                <li key={entry} className="font-mono">
                                  {entry}
                                </li>
                              ))}
                              {changed.length > 6 ? <li>+{changed.length - 6} more</li> : null}
                            </ul>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
              <p className="tabular-nums">
                Page {auditMeta.page} of {Math.max(1, auditMeta.totalPages)} · {auditMeta.total}{' '}
                event{auditMeta.total === 1 ? '' : 's'}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={auditPage <= 1 || auditLoading}
                  onClick={() => setAuditPage((prev) => Math.max(1, prev - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    auditMeta.totalPages === 0 || auditPage >= auditMeta.totalPages || auditLoading
                  }
                  onClick={() => setAuditPage((prev) => prev + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      <FirmLifecycleDialog
        open={lifecycleAction !== null}
        action={lifecycleAction}
        firm={firm}
        onClose={() => setLifecycleAction(null)}
        onCompleted={handleLifecycleCompleted}
      />
    </div>
  );
}
