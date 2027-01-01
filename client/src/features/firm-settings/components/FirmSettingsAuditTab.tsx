import { format } from 'date-fns';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type FirmSettingsAuditEventDto,
  type FirmSettingsPaginatedMeta,
  listFirmSettingsAuditEvents,
} from '@/features/firm-settings/firmSettingsApi';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

export interface FirmSettingsAuditTabProps {
  refreshSignal: number;
}

const DEFAULT_META: FirmSettingsPaginatedMeta = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
};

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

function extractReason(event: FirmSettingsAuditEventDto): string {
  const raw = event.after?.reason;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : '—';
}

function formatDiffSummary(event: FirmSettingsAuditEventDto): string {
  if (!('before' in event) && !('after' in event)) {
    return 'Restricted (diff visibility off)';
  }
  const beforeVersion = event.before?.version;
  const afterVersion = event.after?.version;
  if (typeof beforeVersion === 'number' && typeof afterVersion === 'number') {
    return `v${beforeVersion} → v${afterVersion}`;
  }
  return event.summary;
}

export function FirmSettingsAuditTab({ refreshSignal }: FirmSettingsAuditTabProps) {
  const [items, setItems] = useState<FirmSettingsAuditEventDto[]>([]);
  const [meta, setMeta] = useState<FirmSettingsPaginatedMeta>(DEFAULT_META);
  const [page, setPage] = useState(1);
  const [manualTick, setManualTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);

  const requestKey = `${page}|${refreshSignal}|${manualTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    listFirmSettingsAuditEvents({ page, limit: 10, sortOrder: 'desc' })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setMeta(res.meta);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setItems([]);
        setMeta(DEFAULT_META);
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [page, requestKey]);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-lg">Firm Settings Audit Trail</CardTitle>
          <CardDescription>
            Append-only history of firm profile, numbering, approval, and privacy changes. Zero IP
            or device tracking metadata is stored (OOS-16).
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setManualTick((t) => t + 1)}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <div className="space-y-2" aria-label="Loading audit events">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 animate-pulse rounded bg-canvas" />
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-md border border-brand-primary bg-canvas px-4 py-3 text-sm text-brand-primary"
          >
            <p className="flex items-center gap-2 font-semibold">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>{error.message}</span>
            </p>
            {error.requestId ? (
              <p className="mt-1 font-mono text-xs text-muted-readable">
                Request ID: {error.requestId}
              </p>
            ) : null}
          </div>
        ) : items.length === 0 ? (
          <p className="rounded-md border border-border bg-canvas px-4 py-6 text-center text-sm text-muted-readable">
            No settings changes have been recorded yet.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                <thead className="bg-brand-primary text-surface">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Timestamp
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Action
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Reason
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-xs font-semibold uppercase">
                      Before / After
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {items.map((event) => (
                    <tr key={event.id} className="hover:bg-canvas/50">
                      <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-muted-readable">
                        {formatTimestamp(event.createdAt)}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-brand-primary">{event.action}</td>
                      <td className="px-4 py-2.5 text-muted-readable">{extractReason(event)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-brand-primary">
                        {formatDiffSummary(event)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-readable">
              <p className="tabular-nums">
                Page {meta.page} of {Math.max(meta.totalPages, 1)} ({meta.total} events)
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={meta.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
