import { format } from 'date-fns';
import { AlertCircle, Briefcase, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AssignmentRoleBadge } from '@/features/project-assignments/components/AssignmentRoleBadge';
import { AssignmentStatusBadge } from '@/features/project-assignments/components/AssignmentStatusBadge';
import {
  listMyProjectAssignments,
  type ProjectAssignmentDto,
  type ProjectAssignmentPaginatedMeta,
} from '@/features/project-assignments/projectAssignmentsApi';
import {
  listActiveRestrictions,
  type ProjectAssignmentStatusFilter,
} from '@/features/project-assignments/projectAssignmentSchemas';
import { type ApiClientError, extractApiError } from '@/lib/apiClient';
import { useAuthStore } from '@/store/authStore';

const DEFAULT_META: ProjectAssignmentPaginatedMeta = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

const STATUS_TABS: ReadonlyArray<{ value: ProjectAssignmentStatusFilter; label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'ended', label: 'Ended History' },
  { value: 'all', label: 'All' },
];

export function MyAssignedProjectsPage() {
  const actor = useAuthStore((state) => state.actor);
  const isFirmAdmin = actor?.actorType === 'firmUser' && actor.userType === 'firmAdmin';

  const [items, setItems] = useState<ProjectAssignmentDto[]>([]);
  const [meta, setMeta] = useState<ProjectAssignmentPaginatedMeta>(DEFAULT_META);
  const [statusFilter, setStatusFilter] = useState<ProjectAssignmentStatusFilter>('active');
  const [page, setPage] = useState(1);
  const [reloadTick, setReloadTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);

  const requestKey = `${page}|${statusFilter}|${reloadTick}`;
  const loading = !isFirmAdmin && loadedKey !== requestKey;

  useEffect(() => {
    if (isFirmAdmin) {
      return undefined;
    }

    let cancelled = false;
    listMyProjectAssignments({
      page,
      limit: 20,
      status: statusFilter,
      sortBy: 'assignedAt',
      sortOrder: 'desc',
    })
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
  }, [isFirmAdmin, requestKey, page, statusFilter]);

  if (isFirmAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Assigned Projects
          </h1>
          <p className="mt-1 text-sm text-muted-readable">
            Your workspace access scope within this firm.
          </p>
        </div>

        <section
          data-testid="my-assignments-admin-notice"
          className="rounded-lg border border-border bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 h-6 w-6 shrink-0 text-brand-primary"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-brand-primary">
                  Full Firm Workspace Access
                </h2>
                <p className="max-w-xl text-sm text-muted-readable">
                  Firm Admins have access to all firm projects without individual assignments.
                </p>
              </div>
            </div>
            <Button asChild variant="accent">
              <Link to="/firm/assignments">Manage Team Assignments</Link>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (!loading && error?.status === 403) {
    return (
      <section
        role="alert"
        data-testid="my-assignments-permission-denied"
        className="rounded-lg border border-border bg-surface p-8 text-center"
      >
        <Lock className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-brand-primary">Access Restricted (403)</h1>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
          Unable to view assigned projects with your current session.
        </p>
        {error.requestId ? (
          <p className="mt-3 font-mono text-xs text-muted-readable">
            Request ID: {error.requestId}
          </p>
        ) : null}
      </section>
    );
  }

  const activeShown = items.filter((item) => item.status === 'active').length;
  const endedShown = items.filter((item) => item.status === 'ended').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand-primary">
            Assigned Projects
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-readable">
            Matters assigned to your account in this firm, along with your assignment role, dated
            history, and any project-level restrictions.
          </p>
        </div>

        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => setReloadTick((tick) => tick + 1)}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Refresh</span>
        </Button>
      </div>

      <section aria-label="My assignment summary" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            Total Shown
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">{meta.total}</p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">Active</p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">
            {activeShown}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
            Ended History
          </p>
          <p className="mt-1 text-xl font-semibold text-brand-primary tabular-nums">{endedShown}</p>
        </div>
      </section>

      <div
        role="tablist"
        aria-label="Assignment status filter"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        {STATUS_TABS.map((tab) => {
          const isSelected = statusFilter === tab.value;
          return (
            <Button
              key={tab.value}
              role="tab"
              aria-selected={isSelected}
              variant={isSelected ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => {
                setPage(1);
                setStatusFilter(tab.value);
              }}
            >
              {tab.label}
            </Button>
          );
        })}
      </div>

      {error ? (
        <section
          role="alert"
          data-testid="my-assignments-error"
          className="rounded-lg border border-brand-primary bg-surface p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-brand-primary">
                  Unable to load your assigned projects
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
          data-testid="my-assignments-loading"
          className="space-y-3 rounded-lg border border-border bg-surface p-6"
        >
          {[0, 1, 2].map((row) => (
            <div key={row} className="h-16 animate-pulse rounded bg-border" />
          ))}
        </section>
      ) : items.length === 0 ? (
        <section
          data-testid="my-assignments-empty"
          className="rounded-lg border border-border bg-surface p-8 text-center"
        >
          <Briefcase className="mx-auto h-8 w-8 text-muted-readable" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-brand-primary">
            {statusFilter === 'ended' ? 'No ended assignment history' : 'No assigned projects yet'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-readable">
            {statusFilter === 'ended'
              ? 'Completed or removed project assignments will appear here for reference.'
              : 'No projects are currently assigned to your account. Ask your Firm Admin to assign matters to your workspace.'}
          </p>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {items.map((assignment) => {
              const restrictions = listActiveRestrictions(assignment.permissionsOverride);
              return (
                <article
                  key={assignment.id}
                  data-testid="my-assignment-card"
                  className="rounded-lg border border-border bg-surface p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                    <div>
                      <p className="text-xs font-medium tracking-wide text-muted-readable uppercase">
                        Project ID
                      </p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-brand-primary tabular-nums">
                        {assignment.projectId}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <AssignmentRoleBadge role={assignment.assignmentRole} />
                      <AssignmentStatusBadge status={assignment.status} />
                    </div>
                  </div>

                  <dl className="mt-3 space-y-1.5 text-xs">
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-readable">Assigned At</dt>
                      <dd className="font-medium text-brand-primary tabular-nums">
                        {formatDateTime(assignment.assignedAt)}
                      </dd>
                    </div>
                    {assignment.status === 'ended' ? (
                      <>
                        <div className="flex justify-between gap-4">
                          <dt className="text-muted-readable">Ended At</dt>
                          <dd className="font-medium text-brand-primary tabular-nums">
                            {formatDateTime(assignment.unassignedAt)}
                          </dd>
                        </div>
                        {assignment.unassignReason ? (
                          <div className="flex justify-between gap-4">
                            <dt className="text-muted-readable">Reason</dt>
                            <dd className="text-right text-brand-primary">
                              {assignment.unassignReason}
                            </dd>
                          </div>
                        ) : null}
                      </>
                    ) : null}
                  </dl>

                  {restrictions.length > 0 ? (
                    <div className="mt-3 border-t border-border pt-3">
                      <p className="text-xs font-medium text-muted-readable">
                        Project-Level Restrictions
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {restrictions.map((item) => (
                          <Badge
                            key={`${item.module}-${item.action}`}
                            variant="outline"
                            className="text-brand-primary"
                          >
                            Deny {item.moduleLabel}: {item.actionLabel}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-xs text-muted-readable sm:flex-row sm:items-center sm:justify-between">
            <span className="tabular-nums">
              Page {meta.page} of {Math.max(meta.totalPages, 1)} · {meta.total} assignment
              {meta.total === 1 ? '' : 's'}
            </span>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={meta.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={meta.totalPages === 0 || meta.page >= meta.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
