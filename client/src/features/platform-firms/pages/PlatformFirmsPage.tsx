import { format } from 'date-fns';
import { AlertCircle, Building2, CheckCircle2, Lock, RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FirmStatusBadge } from '@/features/platform-firms/components/FirmStatusBadge';
import { OnboardFirmDialog } from '@/features/platform-firms/components/OnboardFirmDialog';
import {
  type FirmStatus,
  listPlatformFirms,
  type PaginatedMeta,
  type PlatformFirmDto,
  type SortOrder,
} from '@/features/platform-firms/platformFirmsApi';
import {
  FIRM_STATUS_VALUES,
  PLATFORM_FIRM_SORT_OPTIONS,
  type PlatformFirmSortField,
} from '@/features/platform-firms/platformFirmSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';

const DEFAULT_PAGE_LIMIT = 10;

function formatTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function PlatformFirmsPage() {
  const [firms, setFirms] = useState<PlatformFirmDto[]>([]);
  const [meta, setMeta] = useState<PaginatedMeta>({
    page: 1,
    limit: DEFAULT_PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<FirmStatus | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [sortBy, setSortBy] = useState<PlatformFirmSortField>('createdAt');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [onboardOpen, setOnboardOpen] = useState(false);

  const requestKey = `${page}|${statusFilter}|${searchInput}|${sortBy}|${sortOrder}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;

    listPlatformFirms({
      page,
      limit: DEFAULT_PAGE_LIMIT,
      status: statusFilter,
      search: searchInput,
      sortBy,
      sortOrder,
    })
      .then((response) => {
        if (cancelled) return;
        setFirms(response.items);
        setMeta(response.meta);
        setError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(extractApiError(err));
        setFirms([]);
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
    };
  }, [requestKey, page, statusFilter, searchInput, sortBy, sortOrder]);

  const statusCountsOnPage = firms.reduce(
    (acc, firm) => {
      acc[firm.status] += 1;
      return acc;
    },
    { pending: 0, active: 0, suspended: 0, archived: 0 } as Record<FirmStatus, number>,
  );

  const handleCreated = (created: PlatformFirmDto) => {
    setOnboardOpen(false);
    setSuccessNotice(
      `Firm ${created.firmCode} (${created.displayName}) created in ${created.status} status.`,
    );
    setPage(1);
    setReloadTick((tick) => tick + 1);
  };

  const hasFilters = statusFilter !== '' || searchInput.trim().length > 0;
  const isPermissionDenied = error?.status === 403;

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Firm Registry
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Onboard tenant law firms, monitor lifecycle status, and review append-only platform
            governance audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => setReloadTick((tick) => tick + 1)}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
          {isPermissionDenied ? null : (
            <Button variant="accent" size="md" onClick={() => setOnboardOpen(true)}>
              + Onboard Firm
            </Button>
          )}
        </div>
      </section>

      {successNotice ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="firms-success-banner"
          className="flex items-start justify-between gap-3 rounded-lg border border-accent bg-surface px-4 py-3 text-sm text-brand-primary"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{successNotice}</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSuccessNotice(null)}
            aria-label="Dismiss success notice"
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      {isPermissionDenied ? (
        <section
          role="alert"
          data-testid="firms-permission-denied"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            Your platform administrator account does not hold the <code>manageFirms</code>{' '}
            permission required to view or manage the Firm Registry.
          </p>
          {error.requestId ? (
            <p className="mt-3 font-mono text-xs text-muted-readable">
              Request ID: {error.requestId}
            </p>
          ) : null}
        </section>
      ) : (
        <>
          <section
            aria-label="Firm Registry summary counts"
            className="grid grid-cols-2 gap-4 lg:grid-cols-5"
          >
            <article className="rounded-lg border border-border bg-surface p-4">
              <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                Matching Firms
              </p>
              <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                {loading ? '—' : meta.total}
              </p>
              <p className="mt-1 text-xs text-muted-readable">Across all pages</p>
            </article>
            {FIRM_STATUS_VALUES.map((status) => (
              <article key={status} className="rounded-lg border border-border bg-surface p-4">
                <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                  {status}
                </p>
                <p className="mt-2 text-2xl font-semibold text-brand-primary tabular-nums">
                  {loading ? '—' : statusCountsOnPage[status]}
                </p>
                <p className="mt-1 text-xs text-muted-readable">On current page</p>
              </article>
            ))}
          </section>

          <section
            aria-label="Filter firms"
            className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-surface p-4 md:grid-cols-4"
          >
            <div className="space-y-1 md:col-span-2">
              <Label htmlFor="firms-search">Search Firms</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-muted"
                  aria-hidden="true"
                />
                <Input
                  id="firms-search"
                  placeholder="Search by firm code, short code, or name..."
                  value={searchInput}
                  className="pl-9"
                  onChange={(event) => {
                    setSearchInput(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="firms-status-filter">Status</Label>
              <select
                id="firms-status-filter"
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as FirmStatus | '');
                  setPage(1);
                }}
                className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
              >
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="firms-sort-by">Sort By</Label>
              <div className="flex gap-2">
                <select
                  id="firms-sort-by"
                  value={sortBy}
                  onChange={(event) => {
                    setSortBy(event.target.value as PlatformFirmSortField);
                    setPage(1);
                  }}
                  className="flex h-10 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-brand-primary focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {PLATFORM_FIRM_SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Button
                  variant="secondary"
                  size="md"
                  aria-label={`Sort order: ${sortOrder === 'asc' ? 'Ascending' : 'Descending'}`}
                  onClick={() => {
                    setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
                    setPage(1);
                  }}
                >
                  {sortOrder === 'asc' ? 'Asc' : 'Desc'}
                </Button>
              </div>
            </div>
          </section>

          {error ? (
            <section
              role="alert"
              data-testid="firms-error-state"
              className="rounded-lg border border-brand-primary bg-surface p-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-brand-primary">
                      Unable to load Firm Registry
                    </h2>
                    <p className="text-sm text-muted-readable">{error.message}</p>
                    {error.requestId ? (
                      <p className="font-mono text-xs text-muted-readable">
                        Request ID: {error.requestId}
                      </p>
                    ) : null}
                  </div>
                </div>
                <Button variant="secondary" onClick={() => setReloadTick((tick) => tick + 1)}>
                  Retry
                </Button>
              </div>
            </section>
          ) : loading ? (
            <section
              aria-label="Loading firms"
              data-testid="firms-loading-skeleton"
              className="overflow-hidden rounded-lg border border-border bg-surface"
            >
              <div className="h-11 bg-brand-primary" />
              <div className="divide-y divide-border p-4">
                {[0, 1, 2, 3].map((rowIdx) => (
                  <div key={rowIdx} className="flex items-center gap-4 py-3">
                    <div className="h-4 w-24 animate-pulse rounded bg-border" />
                    <div className="h-4 w-16 animate-pulse rounded bg-border" />
                    <div className="h-4 flex-1 animate-pulse rounded bg-border" />
                    <div className="h-6 w-20 animate-pulse rounded-full bg-border" />
                    <div className="h-4 w-28 animate-pulse rounded bg-border" />
                  </div>
                ))}
              </div>
            </section>
          ) : firms.length === 0 ? (
            <section
              data-testid="firms-empty-state"
              className="rounded-lg border border-border bg-surface p-10 text-center"
            >
              <Building2 className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-brand-primary">
                {hasFilters ? 'No firms match your filters' : 'No firms onboarded yet'}
              </h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
                {hasFilters
                  ? 'Try adjusting the search term or status filter.'
                  : 'Create the first law firm tenant to begin workspace onboarding.'}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {hasFilters ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStatusFilter('');
                      setSearchInput('');
                      setPage(1);
                    }}
                  >
                    Clear Filters
                  </Button>
                ) : null}
                <Button variant="accent" onClick={() => setOnboardOpen(true)}>
                  + Onboard Firm
                </Button>
              </div>
            </section>
          ) : (
            <section className="overflow-hidden rounded-lg border border-border bg-surface">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-brand-primary text-xs tracking-wide text-surface uppercase">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Firm Code
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Short Code
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Firm Name
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3 font-semibold">
                        Onboarded At
                      </th>
                      <th scope="col" className="px-4 py-3 text-right font-semibold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {firms.map((firm) => (
                      <tr key={firm.id} className="hover:bg-canvas/60">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-brand-primary">
                          {firm.firmCode}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-brand-primary">
                          {firm.shortCode}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-brand-primary">{firm.displayName}</p>
                          <p className="text-xs text-muted-readable">{firm.legalName}</p>
                        </td>
                        <td className="px-4 py-3">
                          <FirmStatusBadge status={firm.status} />
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-readable tabular-nums">
                          {formatTimestamp(firm.onboardedAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button asChild variant="secondary" size="sm">
                            <Link to={`/platform/firms/${firm.id}`}>View Details</Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-3 border-t border-border bg-surface px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
                <p className="tabular-nums">
                  Page {meta.page} of {Math.max(1, meta.totalPages)} · {meta.total} total firm
                  {meta.total === 1 ? '' : 's'}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={meta.totalPages === 0 || page >= meta.totalPages || loading}
                    onClick={() => setPage((prev) => prev + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      <OnboardFirmDialog
        open={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        onCreated={handleCreated}
      />
    </div>
  );
}
